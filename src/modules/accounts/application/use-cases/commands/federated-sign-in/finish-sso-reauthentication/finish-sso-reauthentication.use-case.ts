import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import type { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { ReauthenticationMethod } from '../../../../models/authentication/reauthentication-method.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { RecentAuthentication } from '../../../../models/sessions/recent-authentication.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { FederatedMembershipAuthority } from '../../../../ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { AuthenticatorAppSecrets } from '../../../../ports/outbound/security/two-step/authenticator-app-secrets.port.js';
import type { Totp } from '../../../../ports/outbound/security/two-step/totp.port.js';
import type { SsoReauthenticationStore } from '../../../../ports/outbound/transactions/federation/sso-reauthentication-store.port.js';
import type { SsoReauthenticationUnitOfWork } from '../../../../ports/outbound/transactions/federation/sso-reauthentication-unit-of-work.port.js';
import {
  lockoutRefusal,
  refuseWrongAnswer,
} from '../../../../services/two-step/challenge-answers.service.js';
import { reauthenticationMethods } from '../../../../services/two-step/recent-authentication.service.js';
import type { FinishSsoReauthenticationInput } from './finish-sso-reauthentication.input.js';

/** A consumed or refused receipt, or a verified one whose membership must be read live first. */
type Redemption =
  | { readonly kind: 'answered'; readonly result: RecentAuthentication | Refusal }
  | { readonly kind: 'verify'; readonly organizationId: string };

/** The receipt as the finish found it under the locks, before any check of its outcome. */
interface Located {
  // #region Properties
  /** The locked flow of the receipt. */
  readonly flow: FederatedSignInFlow;

  /** The version its consumption must match. */
  readonly version: number;
  // #endregion
}

/**
 * Redeems a re-authentication receipt and opens the window of the session
 * (`finishSsoReauthenticationInternal`, "Re-authentication through the company SSO"). After the
 * account and the session of the request (`session.not-found`), the checks run in the contract's
 * order:
 *
 * 1. the receipt is an unexpired, unused re-authentication receipt bound to this account and session
 *    (`auth.sso-reauthentication-expired`, nothing consumed);
 * 2. the callback recorded a verified assertion of the bound link (`auth.sso-reauthentication-failed`);
 * 3. that very link is still active, its connection still configured with the same issuer and its
 *    originating membership active, confirmed by organization-service outside any transaction and
 *    matching the locked local copy (`auth.sso-reauthentication-failed`, even when another
 *    qualifying link remains; `MembershipUnverifiable` when it cannot be read, nothing consumed);
 * 4. the account still confirms with `sso` or `sso-and-authenticator-app`
 *    (`auth.reauthentication-required` with its current methods);
 * 5. for `sso-and-authenticator-app`, the authenticator code is required and checked, a wrong one
 *    counted with the two-step lockout; a code for an account without the app answers
 *    `auth.two-step-not-enabled`.
 *
 * From the second check on, the receipt is consumed whatever follows: the refusal is committed,
 * not thrown. The window opens as a primary proof (`sso`), or a two-step proof with the code.
 */
export class FinishSsoReauthentication {
  // #region Constructor
  /** Binds the transaction, the sessions, the memberships, the receipt digester, the authenticator and the clock. */
  public constructor(
    private readonly unitOfWork: SsoReauthenticationUnitOfWork,
    private readonly sessions: AccountSessions,
    private readonly memberships: FederatedMembershipAuthority | null,
    private readonly credentials: Pick<SocialFlowCredentials, 'digest'>,
    private readonly appSecrets: AuthenticatorAppSecrets,
    private readonly totp: Totp,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Opens the window of the session.
   *
   * @throws {AccountRefusal} `session.not-found`, `auth.sso-reauthentication-expired`,
   * `auth.sso-reauthentication-failed`, `auth.reauthentication-required`,
   * `auth.two-step-not-enabled`, `auth.two-step-code-invalid` or `auth.two-step-locked`.
   * @throws {MembershipUnverifiable} When the membership of the bound link cannot be read.
   */
  public async execute(input: FinishSsoReauthenticationInput): Promise<RecentAuthentication> {
    const receiptHash = this.credentials.digest(input.receipt);
    const sessionId = input.sessionId.toLowerCase();
    const first = await this.unitOfWork.run((store) =>
      this.redeem(store, input, sessionId, receiptHash, null),
    );
    let answered = first;
    if (first.kind === 'verify') {
      // Read outside any transaction; a failure to read it consumes nothing.
      const memberId = await this.liveMemberId(first.organizationId, input.actorUserId);
      answered = await this.unitOfWork.run((store) =>
        this.redeem(store, input, sessionId, receiptHash, { memberId }),
      );
    }
    if (answered.kind !== 'answered') throw new Error('The membership was confirmed twice.');
    if ('reason' in answered.result) throw new AccountRefusal(answered.result);
    return answered.result;
  }

  /**
   * Checks the receipt under the locks of the account, the session and the flow. Without a
   * confirmed membership, a verified receipt is left unconsumed and its organization returned to be
   * read live; a failed one is consumed and refused. With it, the receipt is consumed and every
   * check runs.
   */
  private async redeem(
    store: SsoReauthenticationStore,
    input: FinishSsoReauthenticationInput,
    sessionId: string,
    receiptHash: string,
    confirmed: { readonly memberId: string | null } | null,
  ): Promise<Redemption> {
    const located = await this.locate(store, input.actorUserId, sessionId, receiptHash);
    const now = this.clock.now();
    let redemption: ReturnType<FederatedSignInFlow['redeemReauthentication']>;
    try {
      redemption = located.flow.redeemReauthentication(
        receiptHash,
        { userId: input.actorUserId, sessionId },
        now,
      );
    } catch (error) {
      if (error instanceof FederatedSignInRefusedError) {
        throw new AccountRefusal({ reason: 'sso-reauthentication-expired' });
      }
      throw error;
    }
    const connection = located.flow.snapshot.connection;
    if (connection.provider !== 'saml') throw new Error('A re-authentication flow is always SAML.');
    if (redemption.outcome === 'verified' && confirmed === null) {
      return { kind: 'verify', organizationId: connection.organizationId };
    }
    const memberId = confirmed?.memberId ?? null;
    if (!(await store.saveFlow(redemption.flow, located.version))) {
      throw new Error('The locked re-authentication flow changed during receipt redemption.');
    }
    const failed: Refusal = { reason: 'sso-reauthentication-failed' };
    if (redemption.outcome !== 'verified' || memberId === null) {
      return { kind: 'answered', result: failed };
    }
    // That very link, in the connection the flow was bound to: another link never stands in for it.
    const link = await store.lockSamlLink(input.actorUserId, redemption.linkId, connection);
    if (
      link === null ||
      !store.isConnectionConfigured(link.connection) ||
      (await store.activeMembershipId(input.actorUserId, connection.organizationId)) !== memberId
    ) {
      return { kind: 'answered', result: failed };
    }
    return { kind: 'answered', result: await this.confirm(store, input, sessionId, now) };
  }

  /**
   * Locks the account, then the session (as a revocation locks it), then the re-authentication
   * flow of the receipt.
   *
   * @throws {AccountRefusal} `session.not-found` or `auth.sso-reauthentication-expired`.
   */
  private async locate(
    store: SsoReauthenticationStore,
    userId: string,
    sessionId: string,
    receiptHash: string,
  ): Promise<Located> {
    const user = await store.users.lock(userId);
    if (user === null || (await this.sessions.check(user.id, sessionId, true)) === 'not-found') {
      throw new AccountRefusal({ reason: 'session-not-found' });
    }
    const record = await store.findFlowByReceiptHash(receiptHash);
    if (record === null) throw new AccountRefusal({ reason: 'sso-reauthentication-expired' });
    return record;
  }

  /** Checks the method of the account and its authenticator code, then opens the window. */
  private async confirm(
    store: SsoReauthenticationStore,
    input: FinishSsoReauthenticationInput,
    sessionId: string,
    now: Date,
  ): Promise<RecentAuthentication | Refusal> {
    const methods: readonly ReauthenticationMethod[] = await reauthenticationMethods(
      store,
      input.actorUserId,
    );
    const [method] = methods;
    if (method !== 'sso' && method !== 'sso-and-authenticator-app') {
      return { reason: 'reauthentication-required', methods };
    }
    const verification: TwoStepVerification | null = await store.twoStep.lock(input.actorUserId);
    if (verification === null) {
      if (input.code !== null) return { reason: 'two-step-not-enabled' };
    } else {
      if (input.code === null) return { reason: 'reauthentication-required', methods };
      const locked: Refusal | null = lockoutRefusal(verification, now);
      if (locked !== null) return locked;
      const timeStep: number | null = await this.totp.verify(
        this.appSecrets.open(input.actorUserId, verification.sealedSecret),
        input.code,
        now,
        verification.lastAcceptedTimeStep,
      );
      if (timeStep === null) {
        return refuseWrongAnswer(store, verification, now, 'two-step-code-invalid');
      }
      await store.twoStep.update(verification.recordRightAnswer(timeStep));
    }
    const recent: RecentAuthentication | null = await this.sessions.authenticate(
      input.actorUserId,
      sessionId,
      verification === null ? 'sso' : 'two-step',
    );
    if (recent === null) throw new AccountRefusal({ reason: 'session-not-found' });
    return recent;
  }

  /**
   * Reads, outside any transaction, the member organization-service holds for the account in the
   * organization: its id, or `null` for a confirmed absence.
   *
   * @throws {MembershipUnverifiable} When it cannot be read.
   */
  private async liveMemberId(organizationId: string, userId: string): Promise<string | null> {
    if (this.memberships === null) throw new MembershipUnverifiable();
    let membership;
    try {
      membership = await this.memberships.find(organizationId, userId);
    } catch {
      throw new MembershipUnverifiable();
    }
    return membership?.organizationId === organizationId ? membership.memberId : null;
  }
  // #endregion
}
