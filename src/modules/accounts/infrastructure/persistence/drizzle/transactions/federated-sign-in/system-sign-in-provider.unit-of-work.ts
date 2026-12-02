import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import type { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import { sql } from 'drizzle-orm';

import type { UnitOfWorkOptions } from '../../../../../application/models/transactions/unit-of-work-options.model.js';
import type { AccountsUnitOfWork } from '../../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import type { SignInProviderStore } from '../../../../../application/ports/outbound/transactions/federation/sign-in-provider-store.port.js';
import type { SignInProviderUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import { OutboxSignInProviderEvents } from '../../../../messaging/outbox/federated-sign-in/outbox-sign-in-provider-events.adapter.js';
import { DrizzleFederatedAccountLinkRepository } from '../../repositories/federated-sign-in/drizzle-federated-account-link.repository.js';
import { DrizzleFederatedSignInFlowRepository } from '../../repositories/federated-sign-in/drizzle-federated-sign-in-flow.repository.js';

/**
 * Extends the system transaction of the accounts unit of work with the federated flows, the links
 * and the events of the sign-in providers, so that the lock of the account, the link, the next
 * version and the outbox row commit together. Once a run that appended events resolves, the relay
 * is woken.
 */
export class SystemSignInProviderUnitOfWork implements SignInProviderUnitOfWork {
  // #region Constructor
  /**
   * Joins the runner of the kit to the accounts unit of work; the membership lock of the memberships
   * module joins the same system transaction.
   */
  public constructor(
    private readonly runner: SystemTransactionRunner,
    private readonly accounts: AccountsUnitOfWork,
    private readonly outbox: OutboxWriter,
    private readonly relay: OutboxRelay,
    private readonly memberships: Pick<SignInProviderStore, 'activeMembershipId'>,
  ) {}
  // #endregion

  // #region Methods
  /** Runs the work in one system transaction, joining the account transaction it opens. */
  public async run<TResult>(
    work: (store: SignInProviderStore) => Promise<TResult>,
    options: UnitOfWorkOptions = {},
  ): Promise<TResult> {
    const appends = { count: 0 };
    const result = await this.accounts.run(
      (store) =>
        this.runner.run(
          (scope: TransactionScope): Promise<TResult> => {
            const flows = new DrizzleFederatedSignInFlowRepository(scope);
            const links = new DrizzleFederatedAccountLinkRepository(scope);
            return work({
              ...store,
              providerEvents: new OutboxSignInProviderEvents(scope, this.outbox, () => {
                appends.count += 1;
              }),
              nextFlowId: async () => {
                const allocated = await scope.db.execute<{ id: string }>(
                  sql`select uuidv7() as id`,
                );
                const id = allocated.rows[0]?.id;
                if (id === undefined) throw new Error('The database did not allocate a flow ID.');
                return id;
              },
              insertFlow: (flow) => flows.insert(flow),
              findFlowByReceiptHash: (hash) => flows.findLinkByReceiptHash(hash),
              saveFlow: (flow, version) => flows.save(flow, version),
              socialLinks: (userId) => links.listActiveSocial(userId),
              samlLinks: (userId) => links.listActiveSaml(userId),
              activeMembershipId: (userId, organizationId) =>
                this.memberships.activeMembershipId(userId, organizationId),
              activeLinkOwner: (identity) =>
                identity.provider === 'saml'
                  ? Promise.reject(new Error('A sign-in provider link is always social.'))
                  : links.activeOwner(identity),
              insertSocialLink: (userId, identity, clientId, accountLabel) =>
                links.insertSocial(userId, identity, clientId, accountLabel),
              revokeSocialLink: (userId, link) => links.revoke(userId, link.id, link.identity),
            });
          },
          { readOnly: options.readOnly ?? false },
        ),
      options,
    );
    if (appends.count > 0) this.relay.wake();
    return result;
  }
  // #endregion
}
