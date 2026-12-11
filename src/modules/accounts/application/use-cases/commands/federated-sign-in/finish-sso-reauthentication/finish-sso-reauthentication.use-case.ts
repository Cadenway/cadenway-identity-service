import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import type { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { FlowProofRecorder } from '../../../../models/authentication/flow-proof-recorder.model.js';
import type { ReauthenticationMethod } from '../../../../models/authentication/reauthentication-method.model.js';
import type { Recorded } from '../../../../models/authentication/recorded.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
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
import { recordedOrGone } from '../../../../services/authentication/proof-recording.service.js';
import { reauthenticationMethods } from '../../../../services/two-step/recent-authentication.service.js';
import type { FinishSsoReauthenticationInput } from './finish-sso-reauthentication.input.js';

/** The connection and the link a consumed receipt of a verified assertion is bound to. */
interface Verified {
  // #region Properties
  /** The consumed flow. */
  readonly flowId: string;

  /** The SAML connection of the flow. */
  readonly connection: SamlLinkRecord['connection'];

  /** The SAML link bound at the start, which the finish rechecks. */
  readonly linkId: string;

  /** The originating member confirmed at the start, which the finish requires again. */
  readonly memberId: string;
  // #endregion
}

/**
 * Redeems a re-authentication receipt and opens the window of the session
 * (`finishSsoReauthenticationInternal`, "Re-authentication through the company SSO"). After the
 * account and the session of the request (`session.not-found`, nothing consumed), it consumes the
 * unexpired, unused re-authentication receipt once, on every outcome, and commits that before
 * anything else, then checks in the contract's order:
 *
 * 1. the receipt is bound to this account and session (`auth.sso-reauthentication-expired`, which
 *    also answers an unknown, used or expired receipt);
 * 2. the callback recorded a verified assertion of the bound link (`auth.sso-reauthentication-failed`);
 * 3. that very link is still active, its connection still configured with the same issuer and its
 *    originating membership active, confirmed by organization-service outside any transaction and
 *    matching the locked local copy (`auth.sso-reauthentication-failed`, even when another
 *    qualifying link remains; `MembershipUnverifiable` when it cannot be read, the receipt staying
 *    consumed);
 * 4. the account still confirms with `sso` or `sso-and-authenticator-app`
 *    (`auth.reauthentication-required` with its current methods);
 * 5. for `sso-and-authenticator-app`, the authenticator code is required and checked, a wrong one
 *    counted with the two-step lockout; a code for an account without the app answers
 *    `auth.two-step-not-enabled`.
 *
 * The window opens as a primary proof (`sso`), or a two-step proof with the code.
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
   * @throws {MembershipUnverifiable} When the membership of the bound link cannot be read, after
   * the receipt was consumed.
   */
  public execute(input: FinishSsoReauthenticationInput): Promise<RecentAuthentication> {
    return this.finish(input, {
      requiresKeptFlow: false,
      accepts: (approval) => approval === undefined,
      afterAccountLock: () => Promise.resolve(),
      record: (_store, userId, sessionId, method) =>
        this.sessions.authenticate(userId, sessionId, method),
    });
  }

  /**
   * Consumes the receipt and runs the checks of `execute` in the same order, with the same answers,
   * then lets the recorder record the confirmed proof, in the transaction that checked it, instead
   * of opening the window; the recorder decides which consumed flows it accepts.
   *
   * @param input - The actor, the session, the receipt and the optional authenticator code.
   * @param recorder - What the confirmed proof records.
   * @returns What the recorder recorded.
   * @throws {AccountRefusal} As `execute`.
   * @throws {MembershipUnverifiable} As `execute`.
   */
  public async finish<TResult>(
    input: FinishSsoReauthenticationInput,
    recorder: FlowProofRecorder<TResult>,
  ): Promise<TResult> {
    const receiptHash = this.credentials.digest(input.receipt);
    const sessionId = input.sessionId.toLowerCase();
    const consumed = await this.unitOfWork.run((store) =>
      this.consume(store, input.actorUserId, sessionId, receiptHash, recorder),
    );
    if ('reason' in consumed) throw new AccountRefusal(consumed);
    // Read outside any transaction, once the consumption committed: a failure answers 503 and the
    // receipt cannot be redeemed again.
    const memberId = await this.liveMemberId(consumed.connection.organizationId, input.actorUserId);
    const result = await this.unitOfWork.run((store) =>
      this.recheck(store, input, sessionId, consumed, memberId, recorder),
    );
    if ('reason' in result) throw new AccountRefusal(result);
    return result.recorded;
  }

  /**
   * Locks the account, then the session (as a revocation locks it), then the re-authentication
   * flow of the receipt, and consumes the receipt whatever it holds. Returns the refusal of a
   * receipt of another account or session, of a flow the recorder does not accept or of a failed
   * assertion, committed with the consumption, or the link of a verified one.
   *
   * @throws {AccountRefusal} `session.not-found`, or `auth.sso-reauthentication-expired` for an
   * unknown, used or expired receipt, nothing consumed.
   */
  private async consume(
    store: SsoReauthenticationStore,
    userId: string,
    sessionId: string,
    receiptHash: string,
    recorder: FlowProofRecorder<unknown>,
  ): Promise<Verified | Refusal> {
    const user = await store.users.lock(userId);
    if (user === null || (await this.sessions.check(user.id, sessionId, true)) === 'not-found') {
      throw new AccountRefusal({ reason: 'session-not-found' });
    }
    const located = await store.findFlowByReceiptHash(receiptHash);
    if (located === null) throw new AccountRefusal({ reason: 'sso-reauthentication-expired' });
    let redemption: ReturnType<FederatedSignInFlow['redeemReauthentication']>;
    try {
      redemption = located.flow.redeemReauthentication(
        receiptHash,
        { userId, sessionId },
        this.clock.now(),
      );
    } catch (error) {
      if (error instanceof FederatedSignInRefusedError) {
        throw new AccountRefusal({ reason: 'sso-reauthentication-expired' });
      }
      throw error;
    }
    if (!(await store.saveFlow(redemption.flow, located.version))) {
      throw new Error('The locked re-authentication flow changed during receipt redemption.');
    }
    if (redemption.outcome === 'foreign' || !recorder.accepts(located.approval)) {
      return { reason: 'sso-reauthentication-expired' };
    }
    if (redemption.outcome === 'failed') return { reason: 'sso-reauthentication-failed' };
    const connection = located.flow.snapshot.connection;
    if (connection.provider !== 'saml') throw new Error('A re-authentication flow is always SAML.');
    return {
      flowId: located.flow.snapshot.id,
      connection,
      linkId: redemption.linkId,
      memberId: redemption.memberId,
    };
  }

  /**
   * Under the locks of the account and the session, then of the flow when the recorder requires it
   * still kept, then of the bound link and the local
   * membership, requires organization-service and the local copy to both name the member bound at
   * the start, then checks the method of the account and its authenticator code, and records the
   * proof. A wrong code is committed with its count.
   */
  private async recheck<TResult>(
    store: SsoReauthenticationStore,
    input: FinishSsoReauthenticationInput,
    sessionId: string,
    verified: Verified,
    memberId: string | null,
    recorder: FlowProofRecorder<TResult>,
  ): Promise<Recorded<TResult> | Refusal> {
    const user = await store.users.lock(input.actorUserId);
    if (user === null) throw new AccountRefusal({ reason: 'session-not-found' });
    await recorder.afterAccountLock(user.id);
    if ((await this.sessions.check(user.id, sessionId, true)) === 'not-found') {
      throw new AccountRefusal({ reason: 'session-not-found' });
    }
    // A newer start of the session deleted the flow while its membership was read.
    if (recorder.requiresKeptFlow && !(await store.lockFlow(verified.flowId))) {
      return { reason: 'sso-reauthentication-expired' };
    }
    const failed: Refusal = { reason: 'sso-reauthentication-failed' };
    // The member confirmed at the start: a member removed and added again is another member.
    if (memberId !== verified.memberId) return failed;
    // That very link, in the connection the flow was bound to: another link never stands in for it.
    const link = await store.lockSamlLink(input.actorUserId, verified.linkId, verified.connection);
    if (
      link === null ||
      !store.isConnectionConfigured(link.connection) ||
      (await store.activeMembershipId(input.actorUserId, verified.connection.organizationId)) !==
        verified.memberId
    ) {
      return failed;
    }
    return this.confirm(store, input, sessionId, this.clock.now(), recorder);
  }

  /** Checks the method of the account and its authenticator code, then records the proof. */
  private async confirm<TResult>(
    store: SsoReauthenticationStore,
    input: FinishSsoReauthenticationInput,
    sessionId: string,
    now: Date,
    recorder: FlowProofRecorder<TResult>,
  ): Promise<Recorded<TResult> | Refusal> {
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
    const recorded: Recorded<TResult> | Refusal = recordedOrGone(
      await recorder.record(
        store,
        input.actorUserId,
        sessionId,
        verification === null ? 'sso' : 'two-step',
      ),
    );
    if ('reason' in recorded) throw new AccountRefusal(recorded);
    return recorded;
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
