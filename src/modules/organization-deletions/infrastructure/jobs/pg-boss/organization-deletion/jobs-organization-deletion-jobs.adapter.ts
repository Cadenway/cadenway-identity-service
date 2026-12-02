import type { TransactionScope } from '@cadenway/nest-common/database';
import type { JobProducer } from '@cadenway/nest-jobs/runtime';

import {
  ORGANIZATION_ERASURE_QUEUE,
  ORGANIZATION_SESSION_CLEARANCE_QUEUE,
} from '../../../../../../config/job-queues.js';
import type { OrganizationDeletionJobs } from '../../../../application/ports/outbound/jobs/organization-deletion/organization-deletion-jobs.port.js';

/**
 * `OrganizationDeletionJobs` on the queues of `@cadenway/nest-jobs`, bound to the tenant
 * transaction of a unit of work: each job row is inserted through that transaction, carries its
 * organization, and exists if and only if it commits. The occurrence keys, scoped to the
 * organization by the kit, make a second enqueue of the same occurrence a no-op. The payloads hold
 * ids only.
 */
export class JobsOrganizationDeletionJobs implements OrganizationDeletionJobs {
  // #region Constructor
  /** Binds the jobs to a transaction. */
  public constructor(
    private readonly transaction: TransactionScope,
    private readonly jobs: JobProducer,
  ) {}
  // #endregion

  // #region Methods
  /** Enqueues the clearing of the session contexts of a deletion once per occurrence. */
  public async enqueueSessionClearance(deletionId: string, occurrence: string): Promise<void> {
    await this.jobs.enqueue(
      this.transaction,
      ORGANIZATION_SESSION_CLEARANCE_QUEUE,
      { deletionId },
      { occurrenceKey: occurrence },
    );
  }

  /** Enqueues the erasure once per occurrence. */
  public async enqueueErasure(occurrence: string): Promise<void> {
    await this.jobs.enqueue(this.transaction, ORGANIZATION_ERASURE_QUEUE, null, {
      occurrenceKey: occurrence,
    });
  }
  // #endregion
}
