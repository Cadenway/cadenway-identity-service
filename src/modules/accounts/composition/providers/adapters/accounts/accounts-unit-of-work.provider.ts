import { CONFIG } from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { JobProducer } from '@cadenway/nest-jobs/runtime';
import { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import { FindActiveMembership } from '../../../../../memberships/public/membership/find-active-membership.js';
import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import type { FederatedFinishStore } from '../../../../application/ports/outbound/transactions/federation/federated-finish-store.port.js';
import { SystemAccountsUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/accounts/system-accounts.unit-of-work.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';
import { FEDERATED_SIGN_IN_AUTHORITY } from '../../../tokens/federated-sign-in/federated-sign-in-authority.token.js';

/**
 * Constant accountsUnitOfWorkProvider
 *
 * @description
 * Binds the AccountsUnitOfWork port to the Accounts adapter used at runtime. The standing of an
 * account of the company SSO only reads the local copy of the memberships without a lock, through
 * `FindActiveMembership`, which joins the transaction, and the deployment setting
 * `IDENTITY_SSO_REAUTHENTICATION_ENABLED`.
 *
 * @type {FactoryProvider<AccountsUnitOfWork>}
 */
export const accountsUnitOfWorkProvider: FactoryProvider<AccountsUnitOfWork> = {
  provide: UNIT_OF_WORK,
  inject: [
    SystemTransactionRunner,
    OutboxWriter,
    OutboxRelay,
    JobProducer,
    FEDERATED_SIGN_IN_AUTHORITY,
    CONFIG,
    FindActiveMembership,
  ],
  useFactory: (
    runner: SystemTransactionRunner,
    outbox: OutboxWriter,
    relay: OutboxRelay,
    jobs: JobProducer,
    federation: Pick<FederatedFinishStore, 'isAllowed' | 'isLinkConfigured' | 'activeMembershipId'>,
    config: AppConfig,
    memberships: FindActiveMembership,
  ): AccountsUnitOfWork =>
    new SystemAccountsUnitOfWork(runner, outbox, relay, jobs, federation, {
      enabled: config.IDENTITY_SSO_REAUTHENTICATION_ENABLED,
      findActiveMembershipId: async (userId, organizationId) =>
        (await memberships.execute({ organizationId, userId }))?.memberId ?? null,
    }),
};
