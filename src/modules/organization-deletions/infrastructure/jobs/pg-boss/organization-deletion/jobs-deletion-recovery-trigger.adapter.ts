import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import type { JobProducer } from '@cadenway/nest-jobs/runtime';

import { ORGANIZATION_DELETION_RECOVERY_QUEUE } from '../../../../../../config/job-queues.js';
import type { DeletionRecoveryTrigger } from '../../../../application/ports/outbound/jobs/organization-deletion/deletion-recovery-trigger.port.js';

/**
 * `DeletionRecoveryTrigger` on the `organization.deletion-recovery` queue, enqueued in a system
 * transaction of its own without an occurrence key: each start-up of a replica runs one recovery,
 * which is idempotent.
 */
export class JobsDeletionRecoveryTrigger implements DeletionRecoveryTrigger {
  // #region Constructor
  /** Binds the system runner and the producer. */
  public constructor(
    private readonly system: SystemTransactionRunner,
    private readonly jobs: JobProducer,
  ) {}
  // #endregion

  // #region Methods
  /** Enqueues one run of the recovery. */
  public async trigger(): Promise<void> {
    await this.system.run((transaction: TransactionScope) =>
      this.jobs.enqueue(transaction, ORGANIZATION_DELETION_RECOVERY_QUEUE, null),
    );
  }
  // #endregion
}
