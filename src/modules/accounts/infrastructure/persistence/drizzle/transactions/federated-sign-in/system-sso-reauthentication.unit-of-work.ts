import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';

import type { AccountsUnitOfWork } from '../../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import type { SsoReauthenticationStore } from '../../../../../application/ports/outbound/transactions/federation/sso-reauthentication-store.port.js';
import type { SsoReauthenticationUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/sso-reauthentication-unit-of-work.port.js';
import { DrizzleFederatedAccountLinkRepository } from '../../repositories/federated-sign-in/drizzle-federated-account-link.repository.js';
import { DrizzleFederatedSignInFlowRepository } from '../../repositories/federated-sign-in/drizzle-federated-sign-in-flow.repository.js';

/**
 * Extends the system transaction of the accounts unit of work with the re-authentication flows, the
 * SAML links and the local copy of the memberships, so that the locks of the account, the session,
 * the flow, the link and the membership and the consumption of the receipt commit together.
 */
export class SystemSsoReauthenticationUnitOfWork implements SsoReauthenticationUnitOfWork {
  // #region Constructor
  /**
   * Joins the runner of the kit to the accounts unit of work; the membership lock of the
   * memberships module joins the same system transaction.
   */
  public constructor(
    private readonly runner: SystemTransactionRunner,
    private readonly accounts: AccountsUnitOfWork,
    private readonly authority: Pick<
      SsoReauthenticationStore,
      'activeMembershipId' | 'isConnectionConfigured'
    >,
  ) {}
  // #endregion

  // #region Methods
  /** Runs the work in one system transaction, joining the account transaction it opens. */
  public run<TResult>(
    work: (store: SsoReauthenticationStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.accounts.run((store) =>
      this.runner.run((scope: TransactionScope): Promise<TResult> => {
        const flows = new DrizzleFederatedSignInFlowRepository(scope);
        const links = new DrizzleFederatedAccountLinkRepository(scope);
        return work({
          ...store,
          nextFlowId: async () => {
            const allocated = await scope.db.execute<{ id: string }>(sql`select uuidv7() as id`);
            const id = allocated.rows[0]?.id;
            if (id === undefined) throw new Error('The database did not allocate a flow ID.');
            return id;
          },
          deleteSessionFlows: (sessionId) => flows.deleteReauthenticationFlows(sessionId),
          insertFlow: (flow, attemptSequence) =>
            flows.insertReauthentication(flow, attemptSequence),
          newestAttemptSequence: (sessionId, nowMs) =>
            flows.newestReauthenticationAttemptSequence(sessionId, new Date(nowMs)),
          findFlowByReceiptHash: (hash) => flows.findReauthenticationByReceiptHash(hash),
          saveFlow: (flow, version) => flows.save(flow, version),
          lockSamlLink: async (userId, linkId, connection) => {
            const link = await links.findById(userId, linkId, connection);
            return link?.status === 'active' && link.identity.provider === 'saml'
              ? { id: link.id, connection }
              : null;
          },
          activeMembershipId: (userId, organizationId) =>
            this.authority.activeMembershipId(userId, organizationId),
          isConnectionConfigured: (connection) => this.authority.isConnectionConfigured(connection),
        });
      }),
    );
  }
  // #endregion
}
