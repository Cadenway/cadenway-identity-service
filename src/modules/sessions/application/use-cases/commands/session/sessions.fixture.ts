import { AuthenticationPolicy } from '../../../../domain/aggregates/authentication-policy/authentication-policy.aggregate.js';
import { Session } from '../../../../domain/aggregates/session/session.aggregate.js';
import { memberActivityWindowOf } from '../../../../domain/policies/session/member-activity-window.policy.js';
import type { MemberActivity } from '../../../models/session/member-activity.model.js';
import type { RecordedActivityWindow } from '../../../models/session/recorded-activity-window.model.js';
import type { UserMembership } from '../../../models/session/user-membership.model.js';
import type { MemberActivityRepository } from '../../../ports/outbound/persistence/session/member-activity-repository.port.js';
import type { AuthenticationPolicyRepository } from '../../../ports/outbound/persistence/authentication-policy/authentication-policy-repository.port.js';
import type { TrustedDeviceRepository } from '../../../ports/outbound/persistence/session/trusted-device-repository.port.js';
import type { RevocationGenerationRepository } from '../../../ports/outbound/persistence/session/revocation-generation-repository.port.js';
import type { TwoStepEnrollmentRepository } from '../../../ports/outbound/persistence/session/two-step-enrollment-repository.port.js';
import type { SessionStart } from '../../../../domain/value-objects/session/session-start.value-object.js';
import type { SessionState } from '../../../../domain/value-objects/session/session-state.value-object.js';
import type { ActiveMembership } from '../../../models/session/active-membership.model.js';
import type { DeviceDescription } from '../../../models/session/device-description.model.js';
import type { IssuedToken } from '../../../models/session/issued-token.model.js';
import type { SessionOrigin } from '../../../models/session/session-origin.model.js';
import type { SessionPosition } from '../../../models/session/session-position.model.js';
import type { SessionRecord } from '../../../models/session/session-record.model.js';
import type { SessionsStore } from '../../../models/session/sessions-store.model.js';
import type { DeviceReader } from '../../../ports/outbound/device/session/device-reader.port.js';
import type { ActiveMemberships } from '../../../ports/outbound/memberships/session/active-memberships.port.js';
import type { SessionEvents } from '../../../ports/outbound/messaging/session/session-events.port.js';
import type { OrganizationChoiceRepository } from '../../../ports/outbound/persistence/session/organization-choice-repository.port.js';
import type { SessionRepository } from '../../../ports/outbound/persistence/session/session-repository.port.js';
import type { SessionTokens } from '../../../ports/outbound/security/session/session-tokens.port.js';
import type { Clock } from '../../../ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';

/**
 * Interface StoredSession
 *
 * @description
 * A session row of the fake database.
 */
export interface StoredSession {
  // #region Properties
  /**
   * Property state
   *
   * @description
   * The state of the session.
   *
   * @type {SessionState}
   * @readonly
   */
  readonly state: SessionState;

  /**
   * Property origin
   *
   * @description
   * Its token hash and its browser.
   *
   * @type {SessionOrigin}
   * @readonly
   */
  readonly origin: SessionOrigin;
  // #endregion
}

/**
 * Class InMemorySessions
 *
 * @description
 * A fake `SessionsUnitOfWork` holding its data in memory, committed only when the work resolves.
 */
export class InMemorySessions implements SessionsUnitOfWork {
  // #region Properties
  /**
   * Property sessions
   *
   * @description
   * Committed sessions by id.
   *
   * @type {Map<string, StoredSession>}
   */
  public sessions: Map<string, StoredSession> = new Map<string, StoredSession>();

  /**
   * Property revoked
   *
   * @description
   * Committed `session.revoked.v1` events.
   *
   * @type {{ readonly session: Session; readonly actorUserId: string }[]}
   */
  public revoked: { readonly session: Session; readonly actorUserId: string }[] = [];

  /** Committed organization selection events. */
  public organizationChanges: Session[] = [];

  /**
   * Property activityWrites
   *
   * @description
   * Activity writes committed.
   *
   * @type {number}
   */
  public activityWrites: number = 0;

  /**
   * Property newDevices
   *
   * @description
   * The `session.opened-on-new-device.v1` appended, with the address they go to.
   *
   * @type {{ readonly session: Session; readonly email: string; readonly device: DeviceDescription }[]}
   */
  public newDevices: {
    readonly session: Session;
    readonly email: string;
    readonly device: DeviceDescription;
  }[] = [];

  /**
   * Property choices
   *
   * @description
   * Committed last organization chosen, by account.
   *
   * @type {Map<string, string>}
   */
  public choices: Map<string, string> = new Map<string, string>();

  /**
   * Property policies
   *
   * @description
   * Committed authentication policies, by organization; an organization without one has the
   * default policy.
   *
   * @type {Map<string, AuthenticationPolicy>}
   */
  public policies: Map<string, AuthenticationPolicy> = new Map<string, AuthenticationPolicy>();

  /**
   * Property trustedDevices
   *
   * @description
   * Committed trusted devices, by token hash.
   *
   * @type {Map<string, { readonly userId: string; readonly expiresAt: Date }>}
   */
  public trustedDevices: Map<string, { readonly userId: string; readonly expiresAt: Date }> =
    new Map<string, { readonly userId: string; readonly expiresAt: Date }>();

  /**
   * Property enrollments
   *
   * @description
   * Committed accounts with two-step verification.
   *
   * @type {Set<string>}
   */
  public enrollments: Set<string> = new Set<string>();

  /** Committed session revocation generation of each account; none reads as `0`. */
  public generations: Map<string, number> = new Map<string, number>();

  /** Accounts whose revocation generation a committed transaction locked, in order. */
  public generationLocks: string[] = [];

  /** Committed clearances of sessions, `<deletionId>/<sessionId>`. */
  public deletionClearances: Set<string> = new Set<string>();

  /** Committed last activity window of each membership, by `<organizationId>/<memberId>`. */
  public activityWindows: Map<string, MemberActivity & RecordedActivityWindow> = new Map<
    string,
    MemberActivity & RecordedActivityWindow
  >();

  /** Committed `user.activity-recorded.v1` events. */
  public activityEvents: (MemberActivity & RecordedActivityWindow)[] = [];

  /** The time of the database, from which a transaction takes its activity window. */
  public databaseClock: Clock | null = null;

  /** When set, appending `user.activity-recorded.v1` fails, so the transaction rolls back. */
  public failActivityEvent: boolean = false;

  /**
   * Property ids
   *
   * @description
   * Ids assigned so far.
   *
   * @type {number}
   */
  private ids: number = 0;
  // #endregion

  // #region Methods
  /**
   * Method run
   *
   * @description
   * Runs the work on a copy of the data, committed when it resolves.
   *
   * @param {(store: SessionsStore) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with.
   */
  public async run<TResult>(work: (store: SessionsStore) => Promise<TResult>): Promise<TResult> {
    const sessions: Map<string, StoredSession> = new Map<string, StoredSession>(this.sessions);
    const revoked: { readonly session: Session; readonly actorUserId: string }[] = [
      ...this.revoked,
    ];
    const organizationChanges: Session[] = [...this.organizationChanges];
    const writes: { count: number } = { count: this.activityWrites };
    const newDevices: {
      readonly session: Session;
      readonly email: string;
      readonly device: DeviceDescription;
    }[] = [...this.newDevices];
    const policies = new Map<string, AuthenticationPolicy>(this.policies);
    const devices = new Map<string, { readonly userId: string; readonly expiresAt: Date }>(
      this.trustedDevices,
    );
    const enrolled = new Set<string>(this.enrollments);
    const generations: Map<string, number> = new Map<string, number>(this.generations);
    const generationLocks: string[] = [...this.generationLocks];
    const revocationGenerations: RevocationGenerationRepository = {
      lock: (userId: string): Promise<number> => {
        generationLocks.push(userId);
        generations.set(userId, generations.get(userId) ?? 0);
        return Promise.resolve(generations.get(userId) ?? 0);
      },
      advance: (userId: string): Promise<number> => {
        const next: number = (generations.get(userId) ?? 0) + 1;
        generations.set(userId, next);
        return Promise.resolve(next);
      },
      eraseOfUser: (userId: string): Promise<void> => {
        generations.delete(userId);
        return Promise.resolve();
      },
    };
    const policyOf = (organizationId: string): AuthenticationPolicy =>
      policies.get(organizationId) ?? AuthenticationPolicy.defaultFor(organizationId);
    const restore = (state: SessionState): Session =>
      Session.restore({
        ...state,
        inactivityTimeoutMinutes:
          state.organizationId === null
            ? Session.DEFAULT_INACTIVITY_TIMEOUT_MINUTES
            : policyOf(state.organizationId).snapshot.sessionInactivityTimeoutMinutes,
      });
    const openAt = (state: SessionState, now: Date): boolean => restore(state).isActiveAt(now);
    const choices: Map<string, string> = new Map<string, string>(this.choices);
    const deletionClearances: Set<string> = new Set<string>(this.deletionClearances);
    const activityWindows = new Map<string, MemberActivity & RecordedActivityWindow>(
      this.activityWindows,
    );
    const activityEvents: (MemberActivity & RecordedActivityWindow)[] = [...this.activityEvents];
    const memberActivity: MemberActivityRepository = {
      hasCurrentWindow: (activity: MemberActivity): Promise<boolean> => {
        if (this.databaseClock === null) {
          return Promise.reject(new Error('The spec set no time of the database.'));
        }
        const previous = activityWindows.get(`${activity.organizationId}/${activity.memberId}`);
        return Promise.resolve(
          previous !== undefined &&
            previous.lastActiveAt.getTime() >=
              memberActivityWindowOf(this.databaseClock.now()).getTime(),
        );
      },
      recordWindow: (activity: MemberActivity): Promise<RecordedActivityWindow | null> => {
        if (this.databaseClock === null) {
          return Promise.reject(new Error('The spec set no time of the database.'));
        }
        const key = `${activity.organizationId}/${activity.memberId}`;
        const lastActiveAt: Date = memberActivityWindowOf(this.databaseClock.now());
        const previous = activityWindows.get(key);
        if (previous !== undefined && previous.lastActiveAt.getTime() >= lastActiveAt.getTime()) {
          return Promise.resolve(null);
        }
        const window: RecordedActivityWindow = {
          lastActiveAt,
          version: (previous?.version ?? 0) + 1,
        };
        activityWindows.set(key, { ...activity, ...window });
        return Promise.resolve(window);
      },
      eraseOfUser: (userId: string): Promise<void> => {
        for (const [key, window] of activityWindows) {
          if (window.userId === userId) {
            activityWindows.delete(key);
          }
        }
        return Promise.resolve();
      },
    };
    const repository: SessionRepository = {
      insert: (start: SessionStart, origin: SessionOrigin): Promise<Session> => {
        this.ids += 1;
        const state: SessionState = {
          ...start,
          id: `019a6a2e-4b1c-7d3e-8f5a-${String(this.ids).padStart(12, '0')}`,
          revokedAt: null,
          inactivityTimeoutMinutes: Session.DEFAULT_INACTIVITY_TIMEOUT_MINUTES,
        };
        sessions.set(state.id, { state, origin });
        return Promise.resolve(restore(state));
      },
      findByTokenHash: (tokenHash: string): Promise<Session | null> => {
        const stored: StoredSession | undefined = [...sessions.values()].find(
          (session: StoredSession) => session.origin.tokenHash === tokenHash,
        );
        return Promise.resolve(stored === undefined ? null : restore(stored.state));
      },
      findForUpdate: (id: string): Promise<Session | null> => {
        const stored: StoredSession | undefined = sessions.get(id);
        return Promise.resolve(stored === undefined ? null : restore(stored.state));
      },
      recordActivity: (session: Session): Promise<void> => {
        const stored: StoredSession | undefined = sessions.get(session.id);
        if (stored !== undefined) {
          sessions.set(session.id, { ...stored, state: session.snapshot });
          writes.count += 1;
        }
        return Promise.resolve();
      },
      chooseOrganization: (session: Session): Promise<void> => {
        const stored: StoredSession | undefined = sessions.get(session.id);
        if (stored?.state.version !== session.snapshot.version - 1) {
          return Promise.reject(new Error('The session changed since it was loaded.'));
        }
        sessions.set(session.id, { ...stored, state: session.snapshot });
        return Promise.resolve();
      },
      revoke: (session: Session): Promise<void> => {
        const stored: StoredSession | undefined = sessions.get(session.id);
        if (stored !== undefined) {
          sessions.set(session.id, { ...stored, state: session.snapshot });
        }
        return Promise.resolve();
      },
      findById: (id: string): Promise<Session | null> => {
        const stored: StoredSession | undefined = sessions.get(id);
        return Promise.resolve(stored === undefined ? null : restore(stored.state));
      },
      lockOpenOfUser: (userId: string, now: Date): Promise<Session[]> =>
        Promise.resolve(
          [...sessions.values()]
            .filter(
              (stored: StoredSession) =>
                stored.state.userId === userId && openAt(stored.state, now),
            )
            .map((stored: StoredSession) => restore(stored.state)),
        ),
      lockUnendedOfUser: (userId: string, now: Date): Promise<Session[]> =>
        Promise.resolve(
          [...sessions.values()]
            .filter(
              (stored: StoredSession) =>
                stored.state.userId === userId &&
                stored.state.revokedAt === null &&
                now.getTime() < stored.state.expiresAt.getTime(),
            )
            .map((stored: StoredSession) => restore(stored.state)),
        ),
      lockOpenActingOn: (
        organizationId: string,
        deletionId: string,
        now: Date,
        limit: number,
      ): Promise<Session[]> =>
        Promise.resolve(
          [...sessions.values()]
            .filter(
              (stored: StoredSession) =>
                stored.state.organizationId === organizationId &&
                openAt(stored.state, now) &&
                !deletionClearances.has(`${deletionId}/${stored.state.id}`),
            )
            .sort((left: StoredSession, right: StoredSession) =>
              left.state.id.localeCompare(right.state.id),
            )
            .slice(0, limit)
            .map((stored: StoredSession) => restore(stored.state)),
        ),
      recordDeletionClearance: (session: Session, _organizationId: string, deletionId: string) => {
        deletionClearances.add(`${deletionId}/${session.id}`);
        return Promise.resolve();
      },
      lockUnendedActingOn: (organizationId: string, now: Date, limit: number): Promise<Session[]> =>
        Promise.resolve(
          [...sessions.values()]
            .filter(
              (stored: StoredSession) =>
                stored.state.organizationId === organizationId &&
                stored.state.revokedAt === null &&
                now.getTime() < stored.state.expiresAt.getTime(),
            )
            .sort((left: StoredSession, right: StoredSession) =>
              left.state.id.localeCompare(right.state.id),
            )
            .slice(0, limit)
            .map((stored: StoredSession) => restore(stored.state)),
        ),
      countOpen: (userId: string, now: Date): Promise<number> =>
        Promise.resolve(
          [...sessions.values()].filter(
            (stored: StoredSession) => stored.state.userId === userId && openAt(stored.state, now),
          ).length,
        ),
      listOpen: (
        userId: string,
        now: Date,
        after: SessionPosition | null,
        count: number,
      ): Promise<SessionRecord[]> =>
        Promise.resolve(
          [...sessions.values()]
            .filter(
              (stored: StoredSession) =>
                stored.state.userId === userId && openAt(stored.state, now),
            )
            .sort(
              (left: StoredSession, right: StoredSession) =>
                right.state.signedInAt.getTime() - left.state.signedInAt.getTime() ||
                right.state.id.localeCompare(left.state.id),
            )
            .filter(
              (stored: StoredSession) =>
                after === null ||
                stored.state.signedInAt.getTime() < after.signedInAt.getTime() ||
                (stored.state.signedInAt.getTime() === after.signedInAt.getTime() &&
                  stored.state.id < after.id),
            )
            .slice(0, count)
            .map((stored: StoredSession) => ({
              session: restore(stored.state),
              ipAddress: stored.origin.ipAddress,
              userAgent: stored.origin.userAgent,
            })),
        ),
      findUserAgentsSince: (
        userId: string,
        since: Date,
        limit: number,
      ): Promise<(string | null)[]> =>
        Promise.resolve(
          [
            ...new Set(
              [...sessions.values()]
                .filter(
                  (stored: StoredSession) =>
                    stored.state.userId === userId &&
                    stored.state.lastActiveAt.getTime() > since.getTime(),
                )
                .sort(
                  (left: StoredSession, right: StoredSession) =>
                    right.state.lastActiveAt.getTime() - left.state.lastActiveAt.getTime(),
                )
                .map((stored: StoredSession) => stored.origin.userAgent),
            ),
          ].slice(0, limit),
        ),
      saveAuthentication: (session: Session): Promise<void> => {
        const stored: StoredSession | undefined = sessions.get(session.id);
        if (stored !== undefined) {
          sessions.set(session.id, {
            ...stored,
            state: {
              ...stored.state,
              authenticatedAt: session.snapshot.authenticatedAt,
              twoStepAuthenticatedAt: session.snapshot.twoStepAuthenticatedAt,
            },
          });
        }
        return Promise.resolve();
      },
      eraseOfUser: (userId: string): Promise<void> => {
        for (const [id, stored] of sessions) {
          if (stored.state.userId === userId) {
            sessions.delete(id);
          }
        }
        return Promise.resolve();
      },
    };
    const events: SessionEvents = {
      sessionRevoked: (session: Session, actorUserId: string): Promise<void> => {
        revoked.push({ session, actorUserId });
        return Promise.resolve();
      },
      sessionOrganizationChanged: (session: Session): Promise<void> => {
        organizationChanges.push(session);
        return Promise.resolve();
      },
      sessionOpenedOnNewDevice: (
        session: Session,
        client: { readonly device: DeviceDescription; readonly ipAddress: string },
        notice: { readonly email: string },
      ): Promise<void> => {
        newDevices.push({ session, email: notice.email, device: client.device });
        return Promise.resolve();
      },
      memberActivityRecorded: (
        activity: MemberActivity,
        window: RecordedActivityWindow,
      ): Promise<void> => {
        if (this.failActivityEvent) {
          return Promise.reject(new Error('The outbox refused the event.'));
        }
        activityEvents.push({ ...activity, ...window });
        return Promise.resolve();
      },
    };
    const organizationChoices: OrganizationChoiceRepository = {
      find: (userId: string): Promise<string | null> =>
        Promise.resolve(choices.get(userId) ?? null),
      remember: (userId: string, organizationId: string): Promise<void> => {
        choices.set(userId, organizationId);
        return Promise.resolve();
      },
      erase: (userId: string): Promise<void> => {
        choices.delete(userId);
        return Promise.resolve();
      },
    };
    const policyRepository: AuthenticationPolicyRepository = {
      find: (organizationId: string): Promise<AuthenticationPolicy> =>
        Promise.resolve(policyOf(organizationId)),
      findMany: (organizationIds: readonly string[]): Promise<AuthenticationPolicy[]> =>
        Promise.resolve(organizationIds.map(policyOf)),
      lock: (organizationId: string): Promise<AuthenticationPolicy> =>
        Promise.resolve(policyOf(organizationId)),
      save: (policy: AuthenticationPolicy): Promise<void> => {
        policies.set(policy.snapshot.organizationId, policy);
        return Promise.resolve();
      },
    };
    const trustedDevices: TrustedDeviceRepository = {
      insert: (userId: string, tokenHash: string, expiresAt: Date): Promise<void> => {
        devices.set(tokenHash, { userId, expiresAt });
        return Promise.resolve();
      },
      isTrusted: (userId: string, tokenHash: string, now: Date): Promise<boolean> => {
        const device: { readonly userId: string; readonly expiresAt: Date } | undefined =
          devices.get(tokenHash);
        return Promise.resolve(
          device?.userId === userId && device.expiresAt.getTime() > now.getTime(),
        );
      },
      pruneOfUser: (userId: string, now: Date, keep: number): Promise<void> => {
        const trusted: [string, { readonly userId: string; readonly expiresAt: Date }][] = [
          ...devices,
        ]
          .filter(([, device]) => device.userId === userId)
          .sort(([, left], [, right]) => right.expiresAt.getTime() - left.expiresAt.getTime());
        trusted.forEach(([hash, device], index: number) => {
          if (device.expiresAt.getTime() <= now.getTime() || index >= keep) {
            devices.delete(hash);
          }
        });
        return Promise.resolve();
      },
      deleteOfUser: (userId: string): Promise<number> => {
        let deleted: number = 0;
        for (const [hash, device] of devices) {
          if (device.userId === userId) {
            devices.delete(hash);
            deleted += 1;
          }
        }
        return Promise.resolve(deleted);
      },
    };
    const enrollments: TwoStepEnrollmentRepository = {
      isEnrolled: (userId: string): Promise<boolean> => Promise.resolve(enrolled.has(userId)),
      enroll: (userId: string): Promise<void> => {
        enrolled.add(userId);
        return Promise.resolve();
      },
      unenroll: (userId: string): Promise<void> => {
        enrolled.delete(userId);
        return Promise.resolve();
      },
      enrolledAmong: (userIds: readonly string[]): Promise<ReadonlySet<string>> =>
        Promise.resolve(new Set(userIds.filter((userId: string) => enrolled.has(userId)))),
    };
    const result: TResult = await work({
      sessions: repository,
      organizationChoices,
      events,
      policies: policyRepository,
      trustedDevices,
      enrollments,
      memberActivity,
      revocationGenerations,
    });
    this.generations = generations;
    this.generationLocks = generationLocks;
    this.sessions = sessions;
    this.activityWindows = activityWindows;
    this.activityEvents = activityEvents;
    this.choices = choices;
    this.deletionClearances = deletionClearances;
    this.policies = policies;
    this.trustedDevices = devices;
    this.enrollments = enrolled;
    this.revoked = revoked;
    this.organizationChanges = organizationChanges;
    this.activityWrites = writes.count;
    this.newDevices = newDevices;
    return result;
  }
  // #endregion
}

/**
 * Class FakeActiveMemberships
 *
 * @description
 * A fake copy of the memberships: the active membership of each account in each organization.
 */
export class FakeActiveMemberships implements ActiveMemberships {
  // #region Properties
  /**
   * Property active
   *
   * @description
   * Active memberships by `<organizationId>/<userId>`.
   *
   * @type {Map<string, ActiveMembership>}
   */
  public active: Map<string, ActiveMembership> = new Map<string, ActiveMembership>();

  /** Organizations deleted for good, whose tombstone the copy holds. */
  public deletedOrganizations: Set<string> = new Set<string>();
  // #endregion

  // #region Methods
  /**
   * Method join
   *
   * @description
   * Makes an account a member of an organization, replacing a previous membership there.
   *
   * @param {string} userId - The account.
   * @param {ActiveMembership} membership - The membership.
   */
  public join(userId: string, membership: ActiveMembership): void {
    this.active.set(`${membership.organizationId}/${userId}`, membership);
  }

  /**
   * Method remove
   *
   * @description
   * Ends the membership of an account in an organization.
   *
   * @param {string} userId - The account.
   * @param {string} organizationId - The organization.
   */
  public remove(userId: string, organizationId: string): void {
    this.active.delete(`${organizationId}/${userId}`);
  }

  /**
   * Method find
   *
   * @description
   * The active membership of an account in an organization.
   *
   * @param {string} organizationId - The organization.
   * @param {string} userId - The account.
   * @returns {Promise<ActiveMembership | null>} The membership, or `null`.
   */
  public find(organizationId: string, userId: string): Promise<ActiveMembership | null> {
    return Promise.resolve(this.active.get(`${organizationId}/${userId}`) ?? null);
  }

  /**
   * Method isOrganizationDeleted
   *
   * @description
   * Whether the organization has a tombstone.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} `true` once it is deleted for good.
   */
  public isOrganizationDeleted(organizationId: string): Promise<boolean> {
    return Promise.resolve(this.deletedOrganizations.has(organizationId));
  }

  /**
   * Method listOfUser
   *
   * @description
   * The active memberships of an account, ordered by organization.
   *
   * @param {string} userId - The account.
   * @returns {Promise<readonly UserMembership[]>} Its memberships.
   */
  public listOfUser(userId: string): Promise<readonly UserMembership[]> {
    return Promise.resolve(
      [...this.active.entries()]
        .filter(([key]: [string, ActiveMembership]) => key.endsWith(`/${userId}`))
        .map(([, membership]: [string, ActiveMembership]) => ({
          organizationId: membership.organizationId,
          role: membership.role,
        }))
        .sort((left: UserMembership, right: UserMembership) =>
          left.organizationId.localeCompare(right.organizationId),
        ),
    );
  }
  // #endregion
}

/**
 * Class FakeSessionTokens
 *
 * @description
 * Numbered tokens of the right format, hashed as `hash:<token>`.
 */
export class FakeSessionTokens implements SessionTokens {
  // #region Properties
  /**
   * Property issued
   *
   * @description
   * Tokens drawn so far.
   *
   * @type {number}
   */
  private issued: number = 0;
  // #endregion

  // #region Methods
  /**
   * Method issue
   *
   * @description
   * Draws the next token.
   *
   * @returns {IssuedToken} The token and its fake hash.
   */
  public issue(): IssuedToken {
    this.issued += 1;
    const token: string = String(this.issued).padStart(43, 'T');
    return { token, tokenHash: `hash:${token}` };
  }

  /**
   * Method hashOf
   *
   * @description
   * The fake hash of a token of 43 characters.
   *
   * @param {string} token - The token.
   * @returns {string | null} Its fake hash, or `null`.
   */
  public hashOf(token: string): string | null {
    return token.length === 43 ? `hash:${token}` : null;
  }
  // #endregion
}

/**
 * Class FakeDeviceReader
 *
 * @description
 * Describes every `User-Agent` as Firefox 145 on Windows 10.
 */
export class FakeDeviceReader implements DeviceReader {
  // #region Methods
  /**
   * Method read
   *
   * @description
   * The fixed description, or unknown without a header.
   *
   * @param {string | null} userAgent - The header.
   * @returns {DeviceDescription} The description.
   */
  public read(userAgent: string | null): DeviceDescription {
    if (userAgent === null) {
      return { type: 'unknown', browser: null, browserVersion: null, os: null, osVersion: null };
    }
    if (userAgent.includes('iPhone')) {
      return {
        type: 'mobile',
        browser: 'Safari',
        browserVersion: '18',
        os: 'iOS',
        osVersion: '18.1',
      };
    }
    return {
      type: 'desktop',
      browser: 'Firefox',
      browserVersion: '145',
      os: 'Windows',
      osVersion: null,
    };
  }
  // #endregion
}

/**
 * Class FixedClock
 *
 * @description
 * A clock that stays on an instant until a spec moves it.
 */
export class FixedClock implements Clock {
  // #region Properties
  /**
   * Property instant
   *
   * @description
   * The current instant, in milliseconds.
   *
   * @type {number}
   */
  private instant: number;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Starts the clock.
   *
   * @param {string} iso - The first instant, ISO 8601.
   * @constructor
   */
  public constructor(iso: string) {
    this.instant = Date.parse(iso);
  }
  // #endregion

  // #region Methods
  /**
   * Method now
   *
   * @description
   * Returns the current instant.
   *
   * @returns {Date} A new date for it.
   */
  public now(): Date {
    return new Date(this.instant);
  }

  /**
   * Method advance
   *
   * @description
   * Moves the clock forward.
   *
   * @param {number} milliseconds - How far.
   */
  public advance(milliseconds: number): void {
    this.instant += milliseconds;
  }
  // #endregion
}
