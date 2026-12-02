import { assertNoActiveTransaction } from '@cadenway/nest-common/database';
import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import { RequestDeadlineExceeded } from '../../../../../domain/errors/federated-sign-in/request-deadline-exceeded.error.js';
import type { SocialFlowStore } from '../../../../../application/ports/outbound/transactions/federation/social-flow-store.port.js';
import type { SocialFlowUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import { DrizzleUserRepository } from '../../repositories/accounts/drizzle-user.repository.js';
import { DrizzleFederatedAccountLinkRepository } from '../../repositories/federated-sign-in/drizzle-federated-account-link.repository.js';
import { DrizzleFederatedSignInFlowRepository } from '../../repositories/federated-sign-in/drizzle-federated-sign-in-flow.repository.js';

/**
 * Type CheckSocialAuthority
 *
 * @description
 * Checks the current authority policy using the supplied transaction. This callback must perform
 * database work only because the system runner may retry the transaction.
 *
 * @type {(scope: TransactionScope, userId: string, connection: FederatedConnection, expectedMemberId?: string) => Promise<boolean>}
 */
type CheckSocialAuthority = (
  scope: TransactionScope,
  userId: string,
  connection: FederatedConnection,
  expectedMemberId?: string,
) => Promise<boolean>;

/**
 * Class SystemSocialFlowUnitOfWork
 *
 * @description
 * Opens a committed transaction for each stage of a social sign-in. The authority check is
 * supplied by composition and receives the same scope as the locked account and identity link.
 */
export class SystemSocialFlowUnitOfWork implements SocialFlowUnitOfWork {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Requires the current authority policy check explicitly, with no permissive fallback.
   *
   * @param {SystemTransactionRunner} runner - The system transaction runner.
   * @param {CheckSocialAuthority} checkAuthority - The transaction-bound policy check.
   * @param {() => number | undefined} remainingMs - The time left to the current request (the
   * deadline the API gateway forwards); `undefined` outside a request, where nothing is bounded.
   * @constructor
   */
  public constructor(
    private readonly runner: SystemTransactionRunner,
    private readonly checkAuthority: CheckSocialAuthority,
    private readonly remainingMs: () => number | undefined = () => undefined,
  ) {
    if (typeof checkAuthority !== 'function') {
      throw new Error('A transaction-bound social authority check is required.');
    }
  }
  // #endregion

  // #region Methods
  /**
   * Method run
   *
   * @description
   * Commits this stage before returning, so external provider calls occur after the claim commits.
   * An enclosing transaction is rejected because the system runner would otherwise join it.
   * Within a request, the stage waits for a pooled connection and for its locks no longer than
   * the time left: it then fails with `RequestDeadlineExceeded` (or the lock or statement timeout
   * of PostgreSQL) and writes nothing, rather than committing a receipt nobody waits for.
   *
   * @template TResult
   * @param {(store: SocialFlowStore) => Promise<TResult>} work - The stage to commit.
   * @returns {Promise<TResult>} The stage result after its transaction commits.
   */
  public async run<TResult>(work: (store: SocialFlowStore) => Promise<TResult>): Promise<TResult> {
    assertNoActiveTransaction();
    const remainingMs = this.remainingMs();
    if (remainingMs === undefined) return this.stage(work);
    if (remainingMs < 1) throw new RequestDeadlineExceeded();
    let timer: NodeJS.Timeout | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new RequestDeadlineExceeded());
      }, remainingMs);
    });
    const staged = this.stage(work, true);
    // A stage still waiting for its connection when the deadline ends fails at its first check.
    staged.catch(() => undefined);
    try {
      return await Promise.race([staged, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Runs one stage in its system transaction; when `bounded`, first checks the time left and
   * lowers the lock and statement timeouts of the transaction to it, never raising them.
   */
  private stage<TResult>(
    work: (store: SocialFlowStore) => Promise<TResult>,
    bounded = false,
  ): Promise<TResult> {
    return this.runner.run(async (scope: TransactionScope): Promise<TResult> => {
      if (bounded) {
        const leftMs = Math.floor(this.remainingMs() ?? 0);
        if (leftMs < 1) throw new RequestDeadlineExceeded();
        const limit = `${String(leftMs)}ms`;
        await scope.db.execute(
          sql`select
            set_config('lock_timeout', case when current_setting('lock_timeout') = '0'
              or current_setting('lock_timeout')::interval > ${limit}::interval
              then ${limit} else current_setting('lock_timeout') end, true),
            set_config('statement_timeout', case when current_setting('statement_timeout') = '0'
              or current_setting('statement_timeout')::interval > ${limit}::interval
              then ${limit} else current_setting('statement_timeout') end, true)`,
        );
      }
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      const links = new DrizzleFederatedAccountLinkRepository(scope);
      const users = new DrizzleUserRepository(scope.db);
      return work({
        nextFlowId: async () => {
          const result = await scope.db.execute<{ id: string }>(sql`select uuidv7() as id`);
          const id = result.rows[0]?.id;
          if (id === undefined) throw new Error('The database did not allocate a social flow ID.');
          return id;
        },
        insert: (flow) => flows.insert(flow),
        findByStateHash: (hash) => flows.findByStateHash(hash),
        save: (flow, version, accountLabel, clientId) =>
          flows.save(flow, version, accountLabel, clientId),
        rotateReceipt: (flow, version) => flows.rotateReceipt(flow, version),
        findLink: (identity) => links.findByIdentity(identity),
        readLink: (identity) => links.readByIdentity(identity),
        isEligible: async (userId, connection, expectedMemberId) => {
          const user = await users.lock(userId);
          if (!user?.isVerified) return false;
          return this.checkAuthority(scope, userId, connection, expectedMemberId);
        },
      });
    });
  }
  // #endregion
}
