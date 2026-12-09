import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { SamlSignInCatalog } from '../../../../ports/outbound/federation/saml/saml-sign-in-catalog.port.js';
import type { FederatedMembershipAuthority } from '../../../../ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SsoReauthenticationStore } from '../../../../ports/outbound/transactions/federation/sso-reauthentication-store.port.js';
import type { SsoReauthenticationUnitOfWork } from '../../../../ports/outbound/transactions/federation/sso-reauthentication-unit-of-work.port.js';
import { samlRequestId } from '../../../../services/federated-sign-in/saml-request-id.service.js';
import {
  confirmsWith,
  reauthenticationRequired,
} from '../../../../services/two-step/recent-authentication.service.js';
import type { StartSocialSignInOutput } from '../start-social-sign-in/start-social-sign-in.output.js';
import type { StartSsoReauthenticationInput } from './start-sso-reauthentication.input.js';

/** The methods of an account of the company SSO only, with the setting on. */
const ssoMethods = ['sso', 'sso-and-authenticator-app'] as const;

/** Rolls back an attempt whose link no longer holds under the locks, so that nothing is replaced. */
class LinkNoLongerQualifies extends Error {}

/**
 * Starts the re-authentication of a session at the company SSO
 * (`startSsoReauthenticationInternal`, "Re-authentication through the company SSO"). After the
 * account and the session of the request (`session.not-found`), the account must confirm with `sso`
 * or `sso-and-authenticator-app` (`auth.reauthentication-required` with its methods otherwise,
 * including while the deployment setting keeps them off). Its qualifying SAML links are tried, the
 * most recently used first: the membership of each is read from organization-service outside any
 * transaction, then every check runs again under the locks, the link counting only when the locked
 * local active membership is the confirmed one. The first that holds deletes the previous
 * re-authentication flows of the session and commits a flow bound to the account, the session and
 * that link, with only digests of its RelayState and browser binding. When no link holds and a
 * membership could not be read, the start fails closed (`MembershipUnverifiable`). The
 * `AuthnRequest` carries `ForceAuthn="true"` and is named by the flow. Starting neither opens nor
 * extends the window.
 */
export class StartSsoReauthentication {
  // #region Constructor
  /** Binds the transaction, the sessions, the configured authorities, the memberships, the credentials and the clock. */
  public constructor(
    private readonly unitOfWork: SsoReauthenticationUnitOfWork,
    private readonly sessions: AccountSessions,
    private readonly catalog: SamlSignInCatalog | null,
    private readonly memberships: FederatedMembershipAuthority | null,
    private readonly credentials: Pick<SocialFlowCredentials, 'issue' | 'digest'>,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Commits the open flow and returns the redirect, or `unavailable` when the authority of the
   * committed flow cannot build it.
   *
   * @throws {AccountRefusal} `session.not-found` or `auth.reauthentication-required`.
   * @throws {MembershipUnverifiable} When no link held and a membership could not be read.
   */
  public async execute(input: StartSsoReauthenticationInput): Promise<StartSocialSignInOutput> {
    const sessionId = input.sessionId.toLowerCase();
    const candidates = await this.unitOfWork.run(async (store) => {
      const refusal = await this.refusal(store, input.actorUserId, sessionId, false);
      if (refusal !== null) throw new AccountRefusal(refusal);
      return (await store.companySso(input.actorUserId))?.links ?? [];
    });
    let unresolved = false;
    for (const link of candidates) {
      const memberId = await this.liveMemberId(link.connection.organizationId, input.actorUserId);
      if (memberId === undefined) {
        unresolved = true;
        continue;
      }
      if (memberId === null) continue;
      const issued = this.credentials.issue();
      let flow: FederatedSignInFlow;
      try {
        flow = await this.unitOfWork.run((store) =>
          this.open(store, input.actorUserId, sessionId, link, memberId, issued),
        );
      } catch (error) {
        if (error instanceof LinkNoLongerQualifies) continue;
        throw error;
      }
      return this.redirect(flow, link, issued);
    }
    if (unresolved) throw new MembershipUnverifiable();
    throw new AccountRefusal(
      await this.unitOfWork.run(async (store) => {
        const refusal = await this.refusal(store, input.actorUserId, sessionId, false);
        return refusal ?? reauthenticationRequired(store, input.actorUserId);
      }),
    );
  }

  /**
   * Locks the account, then checks the session of the request and the method of the account, in
   * the contract's order; `null` when both hold.
   */
  private async refusal(
    store: SsoReauthenticationStore,
    userId: string,
    sessionId: string,
    lockSession: boolean,
  ): Promise<Refusal | null> {
    const user = await store.users.lock(userId);
    if (
      user === null ||
      (await this.sessions.check(user.id, sessionId, lockSession)) === 'not-found'
    ) {
      return { reason: 'session-not-found' };
    }
    if (!(await confirmsWith(store, user.id, ssoMethods))) {
      return reauthenticationRequired(store, user.id);
    }
    return null;
  }

  /**
   * Under the locks of the account, the session, the flows of the session, the link and the
   * membership, in that order, checks the link again and commits the flow that replaces the
   * previous ones of the session.
   */
  private async open(
    store: SsoReauthenticationStore,
    userId: string,
    sessionId: string,
    candidate: SamlLinkRecord,
    memberId: string,
    issued: { readonly state: string; readonly browserBinding: string },
  ): Promise<FederatedSignInFlow> {
    const refusal = await this.refusal(store, userId, sessionId, true);
    if (refusal !== null) throw new AccountRefusal(refusal);
    // The flows are locked before the link, as the callback and the finish take them.
    await store.deleteSessionFlows(sessionId);
    const qualifying = (await store.companySso(userId))?.links ?? [];
    const link = await store.lockSamlLink(userId, candidate.id, candidate.connection);
    if (
      !qualifying.some(({ id }) => id === candidate.id) ||
      link === null ||
      !store.isConnectionConfigured(link.connection) ||
      (await store.activeMembershipId(userId, link.connection.organizationId)) !== memberId
    ) {
      throw new LinkNoLongerQualifies();
    }
    try {
      const flow = FederatedSignInFlow.issue(
        {
          id: await store.nextFlowId(),
          connection: link.connection,
          stateHash: this.credentials.digest(issued.state),
          browserBindingHash: this.credentials.digest(issued.browserBinding),
          persistent: false,
          reauthentication: { userId, sessionId, linkId: link.id },
        },
        this.clock.now(),
      );
      await store.insertFlow(flow);
      return flow;
    } catch (error) {
      if (error instanceof FederatedSignInRefusedError) throw new LinkNoLongerQualifies();
      throw error;
    }
  }

  /** Builds the `AuthnRequest` of the committed flow, with `ForceAuthn="true"`. */
  private async redirect(
    flow: FederatedSignInFlow,
    link: SamlLinkRecord,
    issued: { readonly state: string; readonly browserBinding: string },
  ): Promise<StartSocialSignInOutput> {
    const authority = this.catalog?.findByConnection(link.connection) ?? null;
    if (authority === null) return { kind: 'unavailable' };
    const { id, expiresAtMs } = flow.snapshot;
    try {
      const url = await authority.authorizationUrl(samlRequestId(id), issued.state, {
        forceAuthn: true,
      });
      return {
        kind: 'started',
        authorizationUrl: url.href,
        browserBinding: issued.browserBinding,
        expiresAt: new Date(expiresAtMs),
      };
    } catch {
      return { kind: 'unavailable' };
    }
  }

  /**
   * Reads, outside any transaction, the member organization-service holds for the account in the
   * organization: its id, `null` for a confirmed absence, `undefined` when it cannot be read.
   */
  private async liveMemberId(
    organizationId: string,
    userId: string,
  ): Promise<string | null | undefined> {
    if (this.memberships === null) return undefined;
    try {
      const membership = await this.memberships.find(organizationId, userId);
      return membership?.organizationId === organizationId ? membership.memberId : null;
    } catch {
      return undefined;
    }
  }
  // #endregion
}
