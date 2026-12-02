import type { TenantTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import type { JobProducer } from '@cadenway/nest-jobs/runtime';

import type { OrganizationDeletionStore } from '../../../../../application/models/organization-deletion/organization-deletion-store.model.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../../application/ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import { JobsOrganizationDeletionJobs } from '../../../../jobs/pg-boss/organization-deletion/jobs-organization-deletion-jobs.adapter.js';
import { DrizzleOrganizationDeletionRepository } from '../../repositories/organization-deletion/drizzle-organization-deletion.repository.js';

/**
 * `OrganizationDeletionsUnitOfWork` on the tenant runner of the kit: it runs in the tenant
 * transaction of the organization context, joining the one the deduplicator opened for an event,
 * so the forced policies limit it to that organization.
 */
export class TenantOrganizationDeletionsUnitOfWork implements OrganizationDeletionsUnitOfWork {
  // #region Constructor
  /** Binds the tenant runner and the job producer. */
  public constructor(
    private readonly runner: TenantTransactionRunner,
    private readonly jobs: JobProducer,
  ) {}
  // #endregion

  // #region Methods
  /** Runs `work` in the tenant transaction with the adapters bound to it. */
  public run<TResult>(
    work: (store: OrganizationDeletionStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.runner.run((transaction: TransactionScope): Promise<TResult> =>
      work({
        deletions: new DrizzleOrganizationDeletionRepository(transaction.db),
        jobs: new JobsOrganizationDeletionJobs(transaction, this.jobs),
      }),
    );
  }
  // #endregion
}
