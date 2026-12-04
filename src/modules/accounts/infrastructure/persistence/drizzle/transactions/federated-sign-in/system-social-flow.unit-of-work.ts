import { assertNoActiveTransaction } from '@cadenway/nest-common/database';
import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import { RequestDeadlineExceeded } from '../../../../../domain/errors/federated-sign-in/request-deadline-exceeded.error.js';
import type { SocialFlowStore } from '../../../../../application/ports/outbound/transactions/federation/social-flow-store.port.js';
import type { SocialFlowUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import type { SocialSignUpProvisioner } from '../../../../../application/ports/outbound/transactions/federation/social-sign-up-provisioner.port.js';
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
   * @param {(scope: TransactionScope, onAppend: () => void) => SocialSignUpProvisioner} [signUpProvisioner] - Binds
   * account creation to the same transaction as the sign-up receipt and reports outbox appends.
   * @param {() => void} [onSignUpCommitted] - Wakes the outbox relay after a successful commit.
   * @constructor
   */
  public constructor(
    private readonly runner: SystemTransactionRunner,
    private readonly checkAuthority: CheckSocialAuthority,
    private readonly remainingMs: () => number | undefined = () => undefined,
    private readonly signUpProvisioner?: (
      scope: TransactionScope,
      onAppend: () => void,
    ) => SocialSignUpProvisioner,
    private readonly onSignUpCommitted?: () => void,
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
   * Within a request, the stage is bounded by the time left, and only ever fails after its
   * transaction rolled back: a connection that arrives after the deadline is released without
   * running the stage; inside the transaction the lock and statement timeouts are lowered to the
   * time left, and the deadline is checked again just before the commit, so a stage whose last
   * statement ends past it rolls back (`RequestDeadlineExceeded`) instead of committing a receipt
   * nobody waits for.
   *
   * @template TResult
   * @param {(store: SocialFlowStore) => Promise<TResult>} work - The stage to commit.
   * @returns {Promise<TResult>} The stage result after its transaction commits.
   */
  public async run<TResult>(work: (store: SocialFlowStore) => Promise<TResult>): Promise<TResult> {
    assertNoActiveTransaction();
    const remainingMs = this.remainingMs();
    if (remainingMs === undefined) return this.stage(work, false, () => false);
    if (remainingMs < 1) throw new RequestDeadlineExceeded();
    // Bounds the wait for a pooled connection only: once the stage holds one, its transaction
    // decides, and its failure is reported after its rollback.
    let started = false;
    let abandoned = false;
    const staged = this.stage(work, true, () => {
      if (abandoned) return true;
      started = true;
      return false;
    });
    return new Promise<TResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (started) return;
        abandoned = true;
        reject(new RequestDeadlineExceeded());
      }, remainingMs);
      staged.then(
        (result) => {
          clearTimeout(timer);
          if (!abandoned) resolve(result);
        },
        (error: unknown) => {
          clearTimeout(timer);
          if (!abandoned) reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
  }

  /**
   * Runs one stage in its system transaction, unless `abandon` says the caller gave up before a
   * connection arrived. When `bounded`, the transaction first checks the time left and lowers its
   * lock and statement timeouts to it, never raising them, then checks it again after the stage,
   * so that the runner rolls it back rather than commits it late.
   */
  private async stage<TResult>(
    work: (store: SocialFlowStore) => Promise<TResult>,
    bounded: boolean,
    abandon: () => boolean,
  ): Promise<TResult> {
    const committed = await this.runner.run(async (scope: TransactionScope) => {
      const outbox = { appended: false };
      if (abandon()) throw new RequestDeadlineExceeded();
      if (bounded) {
        const limit = `${String(this.leftMs())}ms`;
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
      const result = await work({
        nextFlowId: async () => {
          const allocated = await scope.db.execute<{ id: string }>(sql`select uuidv7() as id`);
          const id = allocated.rows[0]?.id;
          if (id === undefined) throw new Error('The database did not allocate a social flow ID.');
          return id;
        },
        insert: (flow, signupLanguage) => flows.insert(flow, signupLanguage),
        findByStateHash: (hash) => flows.findByStateHash(hash),
        provisionSignUp: (input) => {
          if (this.signUpProvisioner === undefined) {
            throw new Error('Social sign-up provisioning is not configured.');
          }
          return this.signUpProvisioner(scope, () => {
            outbox.appended = true;
          }).provision(input);
        },
        save: (flow, version, accountLabel, clientId) =>
          flows.save(flow, version, accountLabel, clientId),
        findLink: (identity) => links.findByIdentity(identity),
        readLink: (identity) => links.readByIdentity(identity),
        isEligible: async (userId, connection, expectedMemberId) => {
          const user = await users.lock(userId);
          if (!user?.isVerified) return false;
          return this.checkAuthority(scope, userId, connection, expectedMemberId);
        },
      });
      // Past the deadline the runner rolls the stage back instead of committing it.
      if (bounded) this.leftMs();
      return { result, appended: outbox.appended };
    });
    if (committed.appended) this.onSignUpCommitted?.();
    return committed.result;
  }

  /** The whole milliseconds left to the request, at least one; otherwise the deadline is past. */
  private leftMs(): number {
    const left = Math.floor(this.remainingMs() ?? 0);
    if (left < 1) throw new RequestDeadlineExceeded();
    return left;
  }
  // #endregion
}
