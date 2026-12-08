import { ApiToken } from '../../../../domain/aggregates/api-token/api-token.aggregate.js';
import type { OrganizationAccess } from '../../../ports/outbound/sessions/api-token/organization-access.port.js';
import type { ApiTokenDraft } from '../../../../domain/value-objects/api-token/api-token-draft.value-object.js';
import type { ApiTokenState } from '../../../../domain/value-objects/api-token/api-token-state.value-object.js';
import type { ActiveMembership } from '../../../models/api-token/active-membership.model.js';
import type { ApiTokenPosition } from '../../../models/api-token/api-token-position.model.js';
import type { IssuedApiToken } from '../../../models/api-token/issued-api-token.model.js';
import type { ActiveMemberships } from '../../../ports/outbound/memberships/api-token/active-memberships.port.js';
import type { ApiTokenRepository } from '../../../ports/outbound/persistence/api-token/api-token-repository.port.js';
import type { ApiTokenSecrets } from '../../../ports/outbound/security/api-token/api-token-secrets.port.js';
import type { RecentAuthentications } from '../../../ports/outbound/sessions/api-token/recent-authentications.port.js';
import type { ReauthenticationMethods } from '../../../ports/outbound/accounts/api-token/reauthentication-methods.port.js';
import type { ReauthenticationMethod } from '../../../models/api-token/reauthentication-method.model.js';
import type { Clock } from '../../../ports/outbound/time/api-token/clock.port.js';
import type { ApiTokensUnitOfWork } from '../../../ports/outbound/transactions/api-token/api-tokens-unit-of-work.port.js';

/**
 * Interface StoredApiToken
 *
 * @description
 * A row of the fake table: the token and the hash of its secret.
 */
export interface StoredApiToken {
  // #region Properties
  /**
   * Property state
   *
   * @description
   * The token.
   *
   * @type {ApiTokenState}
   * @readonly
   */
  readonly state: ApiTokenState;

  /**
   * Property tokenHash
   *
   * @description
   * The hash of its secret.
   *
   * @type {string}
   * @readonly
   */
  readonly tokenHash: string;
  // #endregion
}

/**
 * Class InMemoryApiTokens
 *
 * @description
 * A fake `ApiTokensUnitOfWork` holding its rows in memory, committed only when the work resolves.
 */
export class InMemoryApiTokens implements ApiTokensUnitOfWork {
  // #region Properties
  /**
   * Property rows
   *
   * @description
   * Committed tokens by id.
   *
   * @type {Map<string, StoredApiToken>}
   */
  public rows: Map<string, StoredApiToken> = new Map<string, StoredApiToken>();

  /**
   * Property useWrites
   *
   * @description
   * Writes of a last use committed.
   *
   * @type {number}
   */
  public useWrites: number = 0;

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
   * Runs the work on a copy of the rows, committed when it resolves.
   *
   * @param {(tokens: ApiTokenRepository) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with.
   */
  public async run<TResult>(
    work: (tokens: ApiTokenRepository) => Promise<TResult>,
  ): Promise<TResult> {
    const rows: Map<string, StoredApiToken> = new Map<string, StoredApiToken>(this.rows);
    const writes: { count: number } = { count: this.useWrites };
    const write = (token: ApiToken): void => {
      const stored: StoredApiToken | undefined = rows.get(token.id);
      if (stored !== undefined) {
        rows.set(token.id, { ...stored, state: token.snapshot });
      }
    };
    const repository: ApiTokenRepository = {
      insert: (draft: ApiTokenDraft, tokenHash: string): Promise<ApiToken> => {
        this.ids += 1;
        const state: ApiTokenState = {
          ...draft,
          id: `019a6c30-7a8b-7c9d-8e0f-${String(this.ids).padStart(12, '0')}`,
        };
        rows.set(state.id, { state, tokenHash });
        return Promise.resolve(ApiToken.restore(state));
      },
      listActive: (
        organizationId: string,
        userId: string,
        now: Date,
        after: ApiTokenPosition | null,
        count: number,
      ): Promise<ApiToken[]> => {
        const listed: ApiToken[] = [...rows.values()]
          .map((stored: StoredApiToken) => ApiToken.restore(stored.state))
          .filter(
            (token: ApiToken) =>
              token.belongsTo(userId, organizationId) &&
              token.isActiveAt(now) &&
              (after === null ||
                token.snapshot.createdAt < after.createdAt ||
                (token.snapshot.createdAt.getTime() === after.createdAt.getTime() &&
                  token.id < after.id)),
          )
          .sort(
            (left: ApiToken, right: ApiToken) =>
              right.snapshot.createdAt.getTime() - left.snapshot.createdAt.getTime() ||
              right.id.localeCompare(left.id),
          );
        return Promise.resolve(listed.slice(0, count));
      },
      lock: (organizationId: string, id: string): Promise<ApiToken | null> => {
        const stored: StoredApiToken | undefined = rows.get(id);
        return Promise.resolve(
          stored?.state.organizationId === organizationId ? ApiToken.restore(stored.state) : null,
        );
      },
      revoke: (token: ApiToken): Promise<void> => {
        write(token);
        return Promise.resolve();
      },
      findByTokenHash: (tokenHash: string): Promise<ApiToken | null> => {
        const stored: StoredApiToken | undefined = [...rows.values()].find(
          (row: StoredApiToken) => row.tokenHash === tokenHash,
        );
        return Promise.resolve(stored === undefined ? null : ApiToken.restore(stored.state));
      },
      recordUse: (token: ApiToken): Promise<void> => {
        write(token);
        writes.count += 1;
        return Promise.resolve();
      },
      lockUnrevokedOfUser: (userId: string): Promise<ApiToken[]> =>
        Promise.resolve(
          [...rows.values()]
            .filter(
              (stored: StoredApiToken) =>
                stored.state.userId === userId && stored.state.revokedAt === null,
            )
            .map((stored: StoredApiToken) => ApiToken.restore(stored.state)),
        ),
      eraseOfUser: (userId: string): Promise<void> => {
        for (const [id, stored] of rows) {
          if (stored.state.userId === userId) {
            rows.delete(id);
          }
        }
        return Promise.resolve();
      },
      eraseBatchOfOrganization: (organizationId: string, limit: number): Promise<number> => {
        let deleted: number = 0;
        for (const [id, stored] of rows) {
          if (deleted < limit && stored.state.organizationId === organizationId) {
            rows.delete(id);
            deleted += 1;
          }
        }
        return Promise.resolve(deleted);
      },
    };
    const result: TResult = await work(repository);
    this.rows = rows;
    this.useWrites = writes.count;
    return result;
  }
  // #endregion
}

/**
 * Class FakeApiTokenSecrets
 *
 * @description
 * Numbered secrets of the contract format, hashed as `hash:<secret>`.
 */
export class FakeApiTokenSecrets implements ApiTokenSecrets {
  // #region Properties
  /**
   * Property issued
   *
   * @description
   * Secrets drawn so far.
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
   * Draws the next secret.
   *
   * @returns {IssuedApiToken} The secret, its prefix and its fake hash.
   */
  public issue(): IssuedApiToken {
    this.issued += 1;
    const secret: string = `cw_pat_Test${String(this.issued).padStart(32, '0')}`;
    return { secret, prefix: secret.slice(0, 11), tokenHash: `hash:${secret}` };
  }

  /**
   * Method hashOf
   *
   * @description
   * The fake hash of a secret of the contract format.
   *
   * @param {string} token - The token.
   * @returns {string | null} Its fake hash, or `null`.
   */
  public hashOf(token: string): string | null {
    return /^cw_pat_[0-9A-Za-z]{36}$/u.test(token) ? `hash:${token}` : null;
  }
  // #endregion
}

/**
 * Class FakeActiveMemberships
 *
 * @description
 * A fake copy of the memberships.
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
  // #endregion

  // #region Methods
  /**
   * Method join
   *
   * @description
   * Makes an account a member of an organization.
   *
   * @param {string} userId - The account.
   * @param {ActiveMembership} membership - The membership.
   */
  public join(userId: string, membership: ActiveMembership): void {
    this.active.set(`${membership.organizationId}/${userId}`, membership);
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
  // #endregion
}

/**
 * A membership proof of organization-service that confirms every account in every organization,
 * with the given `apiTokenGeneration`, and counts its reads.
 */
export class FakeMembershipProofs implements Pick<ActiveMemberships, 'find'> {
  // #region Properties
  /** How many proofs were read. */
  public reads: number = 0;

  /** The organizations whose proof confirms no membership. */
  public readonly absentFrom: Set<string> = new Set<string>();
  // #endregion

  // #region Constructor
  /** Takes the generation every proof carries. */
  public constructor(public apiTokenGeneration: number = 0) {}
  // #endregion

  // #region Methods
  /** The proof of an account in an organization, or `null` when it is absent. */
  public find(organizationId: string): Promise<ActiveMembership | null> {
    this.reads += 1;
    return Promise.resolve(
      this.absentFrom.has(organizationId)
        ? null
        : {
            memberId: '019a6b10-0000-7000-8000-000000000001',
            organizationId,
            role: 'member',
            apiTokenGeneration: this.apiTokenGeneration,
          },
    );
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

/**
 * Class FakeRecentAuthentications
 *
 * @description
 * The status of the sessions of the requests, set by the spec, or a fallback for the others.
 */
export class FakeRecentAuthentications implements RecentAuthentications {
  // #region Properties
  /**
   * Property statuses
   *
   * @description
   * Status by person and session (`<userId>/<sessionId>`).
   *
   * @type {Map<string, 'recent' | 'stale'>}
   */
  public readonly statuses = new Map<string, 'recent' | 'stale'>();

  /**
   * Property checks
   *
   * @description
   * How many checks ran.
   *
   * @type {number}
   */
  public checks: number = 0;

  /**
   * Property fallback
   *
   * @description
   * The status of a session the spec did not set.
   *
   * @type {'recent' | 'stale' | 'not-found'}
   * @readonly
   */
  private readonly fallback: 'recent' | 'stale' | 'not-found';
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the status of the sessions the spec does not set.
   *
   * @param {'recent' | 'stale' | 'not-found'} fallback - That status, `not-found` by default.
   * @constructor
   */
  public constructor(fallback: 'recent' | 'stale' | 'not-found' = 'not-found') {
    this.fallback = fallback;
  }
  // #endregion

  // #region Methods
  /**
   * Method set
   *
   * @description
   * Sets the status of a session.
   *
   * @param {string} userId - The person.
   * @param {string} sessionId - The session.
   * @param {'recent' | 'stale'} status - Its status.
   */
  public set(userId: string, sessionId: string, status: 'recent' | 'stale'): void {
    this.statuses.set(`${userId}/${sessionId}`, status);
  }

  /**
   * Method check
   *
   * @description
   * The status of a session.
   *
   * @param {string} userId - The person.
   * @param {string} sessionId - The session.
   * @returns {Promise<{ readonly status: 'recent' | 'stale' | 'not-found' }>} Its status.
   */
  public check(
    userId: string,
    sessionId: string,
  ): Promise<{ readonly status: 'recent' | 'stale' | 'not-found' }> {
    this.checks += 1;
    return Promise.resolve({
      status: this.statuses.get(`${userId}/${sessionId}`) ?? this.fallback,
    });
  }
  // #endregion
}

/**
 * Class FakeReauthenticationMethods
 *
 * @description
 * The methods of the accounts, set by the spec, `[password]` for the others.
 */
export class FakeReauthenticationMethods implements ReauthenticationMethods {
  // #region Properties
  /**
   * Property methods
   *
   * @description
   * The methods by account.
   *
   * @type {Map<string, readonly ReauthenticationMethod[]>}
   * @readonly
   */
  public readonly methods = new Map<string, readonly ReauthenticationMethod[]>();

  /**
   * Property reads
   *
   * @description
   * How many reads ran.
   *
   * @type {number}
   */
  public reads: number = 0;
  // #endregion

  // #region Methods
  /**
   * Method find
   *
   * @description
   * The methods of an account.
   *
   * @param {string} userId - The account.
   * @returns {Promise<readonly ReauthenticationMethod[]>} Its methods.
   */
  public find(userId: string): Promise<readonly ReauthenticationMethod[]> {
    this.reads += 1;
    return Promise.resolve(this.methods.get(userId) ?? ['password']);
  }
  // #endregion
}

/**
 * Class FakeOrganizationAccess
 *
 * @description
 * A fake authentication policy: the organization is withheld from the accounts it lists.
 */
export class FakeOrganizationAccess implements OrganizationAccess {
  // #region Properties
  /**
   * Property withheldFrom
   *
   * @description
   * The accounts whose organization is withheld, by `<organizationId>/<userId>`.
   *
   * @type {Set<string>}
   * @readonly
   */
  public readonly withheldFrom: Set<string> = new Set<string>();
  // #endregion

  // #region Methods
  /**
   * Method isWithheld
   *
   * @description
   * Whether the organization is withheld from the account.
   *
   * @param {string} organizationId - The organization.
   * @param {string} userId - The account.
   * @returns {Promise<boolean>} `true` when listed.
   */
  public isWithheld(organizationId: string, userId: string): Promise<boolean> {
    return Promise.resolve(this.withheldFrom.has(`${organizationId}/${userId}`));
  }
  // #endregion
}
