import type { PendingClearance } from '../../../../models/organization-deletion/pending-clearance.model.js';
import type { DeletionRecoveryState } from '../../../../models/organization-deletion/deletion-recovery-state.model.js';

/**
 * The system transactions of the recovery of missed deletions: where it stands in the export of
 * organization-service, and the deleted organizations whose erasure did not finish.
 */
export interface DeletionRecoveryUnitOfWork {
  // #region Methods
  /** Where the recovery stands; nothing read yet when it never ran. */
  readState(): Promise<DeletionRecoveryState>;

  /** Stores the cursor the next read of the tail of the export starts from. */
  saveCursor(cursor: string | null): Promise<void>;

  /** Starts a full scan of the export from its first page. */
  startFullScan(startedAt: Date): Promise<void>;

  /** Stores the checkpoint of the full scan in progress. */
  saveScanCursor(cursor: string | null): Promise<void>;

  /** Ends the full scan in progress, recording when it started as the last full scan. */
  finishFullScan(): Promise<void>;

  /**
   * At most `limit` organizations deleted for good whose erasure did not finish and whose next
   * attempt is due at `now`, the earliest due first.
   */
  findErasuresDue(now: Date, limit: number): Promise<string[]>;

  /**
   * At most `limit` clearances of session contexts not finished whose next check is due at
   * `now`, of organizations not deleted for good, the earliest due first.
   */
  findClearancesDue(now: Date, limit: number): Promise<PendingClearance[]>;
  // #endregion
}
