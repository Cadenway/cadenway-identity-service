import type { DeletionRecoveryTrigger } from '../../../../ports/outbound/jobs/organization-deletion/deletion-recovery-trigger.port.js';

/**
 * Starts one run of the recovery of missed deletions now, at the start-up of a replica while the
 * deletion is enabled, so a deletion missed while the service was down is made up without waiting
 * for the schedule. The run is idempotent.
 */
export class StartDeletionRecovery {
  // #region Constructor
  /** Binds the trigger. */
  public constructor(private readonly trigger: DeletionRecoveryTrigger) {}
  // #endregion

  // #region Methods
  /** Enqueues one run. */
  public execute(): Promise<void> {
    return this.trigger.trigger();
  }
  // #endregion
}
