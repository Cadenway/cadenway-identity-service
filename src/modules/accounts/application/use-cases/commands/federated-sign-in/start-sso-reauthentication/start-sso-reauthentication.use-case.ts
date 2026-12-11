import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import type { ApprovalFlowTerms } from '../../../../models/desktop-handoff/approval-flow-terms.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { SamlSignInCatalog } from '../../../../ports/outbound/federation/saml/saml-sign-in-catalog.port.js';
import type { SamlSignInConnection } from '../../../../ports/outbound/federation/saml/saml-sign-in-connection.port.js';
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

/** Rolls back an attempt whose `AuthnRequest` cannot be built, so that nothing is replaced. */
class RequestUnavailable extends Error {}

/** One attempt to open a flow for a candidate link: the actor, the session and what it binds. */
interface Attempt {
  // #region Properties
  /** The account of the request. */
  readonly userId: string;

  /** The session of the request, in lower case. */
  readonly sessionId: string;

  /** The `attemptSequence` of the start, or `null` without one. */
  readonly attemptSequence: number | null;

  /** The member organization-service confirmed for the candidate link. */
  readonly memberId: string;

  /** The RelayState and browser binding of the flow, of which only digests are kept. */
  readonly issued: { readonly state: string; readonly browserBinding: string };

  /** The terms of the desktop approval the flow is for, or `undefined` for a re-authentication. */
  readonly approval: ApprovalFlowTerms | undefined;
  // #endregion
}

/**
 * Starts the re-authentication of a session at the company SSO
 * (`startSsoReauthenticationInternal`, "Re-authentication through the company SSO"). After the
 * account and the session of the request (`session.not-found`), the account must confirm with `sso`
 * or `sso-and-authenticator-app` (`auth.reauthentication-required` with its methods otherwise,
 * including while the deployment setting keeps them off). The SAML link that opened the session is
 * selected while it still qualifies; the other qualifying links, the most recently used first, are
 * tried only for a session that does not name its link (opened before it was recorded, or by
 * another sign-in) or once that link is confirmed ineligible. The membership of the selected link
 * is read from organization-service outside any transaction: when it cannot be read, the start
 * fails closed (`MembershipUnverifiable`) and never falls back; a confirmed absence or another
 * member moves on to the next link. Every check then runs again under the locks, the link counting
 * only when the locked local active membership is the confirmed one. The first that holds deletes
 * the previous re-authentication flows of the session and commits a flow bound to the account, the
 * session, that link and the confirmed member, with only digests of its RelayState and browser
 * binding. The `AuthnRequest` carries `ForceAuthn="true"`, is named by the flow and is built before
 * the flow is issued at its very `IssueInstant`, the instant the callback's freshness check starts
 * from; when it cannot be built, nothing is replaced (`unavailable`). When no link holds, the start
 * answers `auth.sso-reauthentication-failed` while the account still confirms with `sso` or
 * `sso-and-authenticator-app` (the local copy of the memberships has not caught up with
 * organization-service yet), and `auth.reauthentication-required` with the current methods when they
 * changed meanwhile. Starting neither opens nor extends the window.
 *
 * A start that carries an `attemptSequence` lower than that of a flow of the session still kept (the
 * end of its flow or receipt not reached) is older than that flow: after the checks of the account
 * and the session, it answers `auth.sso-reauthentication-superseded` and replaces nothing, so a start
 * the browser gave up on but that arrives late cannot delete a newer flow. It is checked before the
 * memberships are read and again under the locks, where every start of the session is serialized by
 * the locks of the account and the session. A start without one, or with one at least as high,
 * replaces the previous flows; a flow started without one holds no order.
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
   * Commits the open flow and returns the redirect, or `unavailable`, nothing replaced, when the
   * authority of the selected link cannot build its request.
   *
   * @param input - The actor, the session and the optional `attemptSequence` of the start.
   * @param approval - For a flow that approves a desktop sign-in handoff (on a unit of work of the
   * desktop approval flows), the challenge and the epoch it keeps; omitted for a re-authentication.
   *
   * @throws {AccountRefusal} `session.not-found`, `auth.reauthentication-required`,
   * `auth.sso-reauthentication-superseded` when a newer flow of the session is kept or, when no link
   * passed the authoritative check, `auth.sso-reauthentication-failed`.
   * @throws {MembershipUnverifiable} When the membership of the selected link cannot be read.
   */
  public async execute(
    input: StartSsoReauthenticationInput,
    approval?: ApprovalFlowTerms,
  ): Promise<StartSocialSignInOutput> {
    const sessionId = input.sessionId.toLowerCase();
    const { attemptSequence } = input;
    const candidates = await this.unitOfWork.run(async (store) => {
      const refusal = await this.refusal(store, input.actorUserId, sessionId, false);
      if (refusal !== null) throw new AccountRefusal(refusal);
      const qualifying = (await store.companySso(input.actorUserId))?.links ?? [];
      const origin = await this.sessions.originatingSamlLink(input.actorUserId, sessionId);
      return originFirst(qualifying, origin);
    });
    for (const link of candidates) {
      const memberId = await this.liveMemberId(link.connection.organizationId, input.actorUserId);
      // Confirmed ineligible: the next link may stand in, the session's own link first.
      if (memberId === null) continue;
      const authority = this.catalog?.findByConnection(link.connection) ?? null;
      if (authority === null) return { kind: 'unavailable' };
      const issued = this.credentials.issue();
      try {
        return await this.unitOfWork.run((store) =>
          this.open(
            store,
            { userId: input.actorUserId, sessionId, attemptSequence, memberId, issued, approval },
            link,
            authority,
          ),
        );
      } catch (error) {
        if (error instanceof RequestUnavailable) return { kind: 'unavailable' };
        if (error instanceof LinkNoLongerQualifies) continue;
        throw error;
      }
    }
    // No link passed the authoritative check: the methods only when they changed meanwhile,
    // otherwise a refusal the client can act on without starting the SSO again at once.
    throw new AccountRefusal(
      await this.unitOfWork.run(
        async (store): Promise<Refusal> =>
          (await this.refusal(store, input.actorUserId, sessionId, false)) ?? {
            reason: 'sso-reauthentication-failed',
          },
      ),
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
   * `auth.sso-reauthentication-superseded` when a flow of the session still kept was started with a
   * higher `attemptSequence` than this start; `null` otherwise, and always for a start without one.
   */
  private async superseded(
    store: SsoReauthenticationStore,
    sessionId: string,
    attemptSequence: number | null,
  ): Promise<Refusal | null> {
    if (attemptSequence === null) return null;
    const newest = await store.newestAttemptSequence(sessionId, this.clock.now().getTime());
    return newest !== null && attemptSequence < newest
      ? { reason: 'sso-reauthentication-superseded' }
      : null;
  }

  /**
   * Under the locks of the account, the session, the flows of the session, the link and the
   * membership, in that order, refuses a start older than a kept flow of the session, checks the
   * link again, builds its `AuthnRequest` with
   * `ForceAuthn="true"` and commits the flow that replaces the previous ones of the session. The
   * flow is issued at the `IssueInstant` the request states, so that the freshness the callback
   * requires starts at that very instant whatever the insert takes, and it binds the member
   * confirmed by organization-service.
   */
  private async open(
    store: SsoReauthenticationStore,
    attempt: Attempt,
    candidate: SamlLinkRecord,
    authority: SamlSignInConnection,
  ): Promise<StartSocialSignInOutput> {
    const { userId, sessionId, attemptSequence, memberId, issued, approval } = attempt;
    // After the membership checks, as the contract orders the refusals. The locks of the account
    // and the session serialize the starts of the session, and the flows of the session are locked
    // before their expiry is read, so neither a newer start nor a callback that extends a flow can
    // commit between this check and the replacement.
    const refusal =
      (await this.refusal(store, userId, sessionId, true)) ??
      (await this.superseded(store, sessionId, attemptSequence));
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
    const id = await store.nextFlowId();
    const before = this.clock.now().getTime();
    let request: Awaited<ReturnType<SamlSignInConnection['authorizationUrl']>>;
    try {
      // Built locally, without any call to the identity provider.
      request = await authority.authorizationUrl(samlRequestId(id), issued.state, {
        forceAuthn: true,
      });
    } catch {
      throw new RequestUnavailable();
    }
    const issuedAtMs = request.issuedAt.getTime();
    // An instant outside the build would move the freshness bound: never persist one.
    if (issuedAtMs < before || issuedAtMs > this.clock.now().getTime()) {
      throw new RequestUnavailable();
    }
    let flow: FederatedSignInFlow;
    try {
      flow = FederatedSignInFlow.issue(
        {
          id,
          connection: link.connection,
          stateHash: this.credentials.digest(issued.state),
          browserBindingHash: this.credentials.digest(issued.browserBinding),
          persistent: false,
          reauthentication: { userId, sessionId, linkId: link.id, memberId },
        },
        request.issuedAt,
      );
    } catch (error) {
      if (error instanceof FederatedSignInRefusedError) throw new LinkNoLongerQualifies();
      throw error;
    }
    await store.insertFlow(flow, attemptSequence, approval);
    return {
      kind: 'started',
      authorizationUrl: request.url.href,
      browserBinding: issued.browserBinding,
      expiresAt: new Date(flow.snapshot.expiresAtMs),
    };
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

/**
 * The qualifying links in the order the start tries them: the link that opened the session first
 * when it still qualifies, then the others, the most recently used first.
 */
function originFirst(
  qualifying: readonly SamlLinkRecord[],
  origin: string | null,
): readonly SamlLinkRecord[] {
  const own = qualifying.find(({ id }) => id === origin);
  return own === undefined ? qualifying : [own, ...qualifying.filter((link) => link !== own)];
}
