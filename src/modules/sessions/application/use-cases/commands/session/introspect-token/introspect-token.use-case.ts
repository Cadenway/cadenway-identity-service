import type { Session } from '../../../../../domain/aggregates/session/session.aggregate.js';
import { SESSION_SCOPES } from '../../../../../domain/policies/session/session-scopes.policy.js';
import type { ActiveMembership } from '../../../../models/session/active-membership.model.js';
import type { MemberActivity } from '../../../../models/session/member-activity.model.js';
import { isOrganizationWithheld } from '../../../../services/authentication-policy/organization-access.service.js';
import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { ActiveMemberships } from '../../../../ports/outbound/memberships/session/active-memberships.port.js';
import type { SessionTokens } from '../../../../ports/outbound/security/session/session-tokens.port.js';
import type { Clock } from '../../../../ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { IntrospectTokenInput } from './introspect-token.input.js';
import type { IntrospectTokenOutput } from './introspect-token.output.js';

/**
 * Class IntrospectToken
 *
 * @description
 * Tells whether the token of a session cookie is active (`POST /internal/v1/tokens/introspect`).
 * The gateway calls it on every request that carries the cookie and never caches the answer, so a
 * revoked session stops at the next request. A malformed, unknown, expired, inactive or revoked
 * token answers `active: false`, never an error. An active answer counts as activity, recorded at
 * most once a minute; calling twice has the effect of calling once.
 *
 * The answer carries the current organization of the session and the role of the account there.
 * A configured Organization authority is checked outside the transaction. A rollout without
 * that authority reads the copy of the memberships in the system transaction. The answer is
 * `null` for both when the
 * session has none, or when the membership it acts through is no longer active (a removal), as
 * `ActiveToken.organizationId` of the contract says. A session holds every scope (decision 7).
 *
 * The inactivity of the session is the one of the policy of the organization it names (decision 8
 * of P2c). When that policy requires two-step verification for the role of the member, whose account
 * has none, the organization is withheld: `organizationId` and `role` are `null` and
 * `withheldOrganizationId` names it ("Withheld organization" of the internal contract).
 *
 * With `recordActivity`, which the gateway sets on member activity requests only ("Member
 * activity" of the internal contract) and while `IDENTITY_MEMBER_ACTIVITY_ENABLED` is on, an
 * answer with an organization, whose session is still acting through it once locked, records the
 * five-minute window of activity of the membership, at most once per window, and appends
 * `user.activity-recorded.v1` in the same transaction as the session's own activity: both commit
 * together or not at all. The answer itself is the same with or without the marker.
 */
export class IntrospectToken {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transaction of the introspection.
   *
   * @type {SessionsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: SessionsUnitOfWork;

  /**
   * Property tokens
   *
   * @description
   * Hashes the presented token.
   *
   * @type {SessionTokens}
   * @readonly
   */
  private readonly tokens: SessionTokens;

  /**
   * Property memberships
   *
   * @description
   * The copy of the memberships.
   *
   * @type {ActiveMemberships}
   * @readonly
   */
  private readonly memberships: ActiveMemberships;

  /**
   * Property clock
   *
   * @description
   * The time of the request.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;

  /** The live authority, configured independently of the projection used for selection. */
  private readonly authority: Pick<ActiveMemberships, 'find'> | null;

  /**
   * Whether the `recordActivity` marker records member activity (`IDENTITY_MEMBER_ACTIVITY_ENABLED`):
   * off, a marked introspection answers the same and records nothing, so operations decide when
   * the writes start, once this release is the rollback floor of the environment.
   */
  private readonly memberActivityEnabled: boolean;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the introspection.
   *
   * @param {SessionsUnitOfWork} unitOfWork - The transaction of the introspection.
   * @param {SessionTokens} tokens - Hashes the presented token.
   * @param {ActiveMemberships} memberships - The copy of the memberships.
   * @param {Clock} clock - The time of the request.
   * @param {Pick<ActiveMemberships, 'find'> | null} authority - The live membership authority.
   * @param {boolean} memberActivityEnabled - Whether the marker records member activity.
   * @constructor
   */
  public constructor(
    unitOfWork: SessionsUnitOfWork,
    tokens: SessionTokens,
    memberships: ActiveMemberships,
    clock: Clock,
    authority: Pick<ActiveMemberships, 'find'> | null = null,
    memberActivityEnabled: boolean = false,
  ) {
    this.unitOfWork = unitOfWork;
    this.tokens = tokens;
    this.memberships = memberships;
    this.clock = clock;
    this.authority = authority;
    this.memberActivityEnabled = memberActivityEnabled;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Introspects a token.
   *
   * @param {IntrospectTokenInput} input - The value of the cookie.
   * @returns {Promise<IntrospectTokenOutput>} Whether it is active, and its subject when it is.
   */
  public async execute(input: IntrospectTokenInput): Promise<IntrospectTokenOutput> {
    const tokenHash: string | null = this.tokens.hashOf(input.token);
    if (tokenHash === null) {
      return { active: false };
    }
    const authority = this.authority;
    if (authority === null) {
      return this.unitOfWork.run(async (store): Promise<IntrospectTokenOutput> => {
        const session = await store.sessions.findByTokenHash(tokenHash);
        const now = this.clock.now();
        if (!session?.isActiveAt(now)) {
          return { active: false };
        }
        if (session.snapshot.samlMembership != null) {
          return { active: false };
        }
        const membership =
          session.organizationId === null
            ? null
            : await this.memberships.find(session.organizationId, session.userId);
        return this.answer(store, session, now, membership, input.recordActivity === true);
      });
    }

    const selected = await this.unitOfWork.run((store) =>
      store.sessions.findByTokenHash(tokenHash),
    );
    if (!selected?.isActiveAt(this.clock.now())) {
      return { active: false };
    }
    const selectedMembership =
      selected.organizationId === null
        ? Promise.resolve(null)
        : authority.find(selected.organizationId, selected.userId);
    const source = selected.snapshot.samlMembership ?? null;
    const sourceMembership =
      source === null || source.organizationId === selected.organizationId
        ? selectedMembership
        : authority.find(source.organizationId, selected.userId);
    const [membership, provenSource] = await Promise.all([selectedMembership, sourceMembership]);
    if (source !== null && provenSource?.memberId !== source.memberId) {
      return { active: false };
    }

    return this.unitOfWork.run(async (store): Promise<IntrospectTokenOutput> => {
      const current = await store.sessions.findByTokenHash(tokenHash);
      const now = this.clock.now();
      if (!current?.isActiveAt(now) || current.id !== selected.id) {
        return { active: false };
      }
      const currentSource = current.snapshot.samlMembership ?? null;
      if (
        currentSource?.organizationId !== source?.organizationId ||
        currentSource?.memberId !== source?.memberId
      ) {
        return { active: false };
      }
      const sameSelection =
        current.userId === selected.userId &&
        current.organizationId === selected.organizationId &&
        current.snapshot.memberId === selected.snapshot.memberId;
      return this.answer(
        store,
        current,
        now,
        sameSelection ? membership : null,
        input.recordActivity === true,
      );
    });
  }

  /**
   * Records activity and applies the local authentication policy to the proven role. With the
   * marker of a member activity request, an answer that gives the session an organization context
   * also records the window of activity of its membership, with `user.activity-recorded.v1`, in
   * this same transaction: a withheld organization or a session without one records nothing.
   */
  private async answer(
    store: SessionsStore,
    session: Session,
    now: Date,
    membership: ActiveMembership | null,
    memberActivityRequest: boolean,
  ): Promise<IntrospectTokenOutput> {
    const active = session.recordActivity(now);
    if (active !== session) {
      await store.sessions.recordActivity(active);
    }
    const acting =
      membership !== null &&
      active.organizationId === membership.organizationId &&
      active.isActingThrough(membership.memberId)
        ? membership
        : null;
    const withheld =
      acting !== null &&
      (await isOrganizationWithheld(store, acting.organizationId, active.userId, acting.role));
    const current = withheld ? null : acting;
    const outcome =
      this.memberActivityEnabled && memberActivityRequest && current !== null
        ? await this.recordMemberActivity(
            store,
            active.id,
            {
              organizationId: current.organizationId,
              memberId: current.memberId,
              userId: active.userId,
            },
            now,
          )
        : 'unlocked';
    if (outcome === 'session-ended') {
      return { active: false };
    }
    // What the locked session shows wins over the read without a lock: a session that left the
    // organization, or acts on one deleted for good, answers without its context.
    const answered = outcome === 'organization-left' ? null : current;
    return {
      active: true,
      tokenType: 'session',
      sessionId: active.id,
      userId: active.userId,
      organizationId: answered?.organizationId ?? null,
      role: answered?.role ?? null,
      scopes: [...SESSION_SCOPES],
      expiresAt: active.snapshot.expiresAt,
      withheldOrganizationId: withheld ? acting.organizationId : null,
    };
  }

  /**
   * Records the current five-minute window of a membership once, and appends its event only when
   * the window is new: a window already recorded writes, locks and emits nothing.
   *
   * Before a write it locks the session, as the clearance of a scheduled deletion and the
   * revocation and erasure of a deleted account do, and goes on only while the locked session is
   * still active and acting through that very membership: the read of the introspection takes no
   * lock (the session activity is written at most once a minute), and an account erasure deletes
   * the sessions before the windows. A revoked or deleted session answers `session-ended`, one
   * that left the membership `organization-left`, so the answer never keeps what the read without
   * a lock saw.
   *
   * It then reads the tombstone of the organization under its shared advisory lock, which the
   * record of the tombstone at the final deletion takes exclusively and holds with the deletion
   * state: a window written before the tombstone commits is deleted by the erasure enqueued with
   * it, and once the tombstone is there nothing is written and the session answers without the
   * organization (`organization-left`). The session lock alone would not do: the erasure skips an
   * expired session, so a request held across the expiry of its session would otherwise write
   * after the erasure.
   */
  private async recordMemberActivity(
    store: SessionsStore,
    sessionId: string,
    activity: MemberActivity,
    now: Date,
  ): Promise<'unlocked' | 'checked' | 'session-ended' | 'organization-left'> {
    if (await store.memberActivity.hasCurrentWindow(activity)) {
      return 'unlocked';
    }
    const locked = await store.sessions.findForUpdate(sessionId);
    if (!locked?.isActiveAt(now)) {
      return 'session-ended';
    }
    if (
      locked.organizationId !== activity.organizationId ||
      !locked.isActingThrough(activity.memberId) ||
      (await this.memberships.isOrganizationDeleted(activity.organizationId))
    ) {
      return 'organization-left';
    }
    const window = await store.memberActivity.recordWindow(activity);
    if (window !== null) {
      await store.events.memberActivityRecorded(activity, window);
    }
    return 'checked';
  }
  // #endregion
}
