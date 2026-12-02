/**
 * The system transactions of the recovery of missed deletions: its cursor in the export of
 * organization-service, and the deleted organizations whose erasure did not finish.
 */
export interface DeletionRecoveryUnitOfWork {
  // #region Methods
  /** The cursor the next read of the export starts from, `null` for the first page. */
  readCursor(): Promise<string | null>;

  /** Stores the cursor the next read of the export starts from. */
  saveCursor(cursor: string | null): Promise<void>;

  /**
   * At most `limit` organizations deleted for good whose erasure did not finish and whose next
   * attempt is due at `now`, the earliest due first.
   */
  findErasuresDue(now: Date, limit: number): Promise<string[]>;
  // #endregion
}
