/** Where the recovery of missed deletions stands in the export of organization-service. */
export interface DeletionRecoveryState {
  // #region Properties
  /** The cursor the next read of the tail of the export starts from, `null` for the first page. */
  readonly cursor: string | null;

  /** When the full scan in progress started, `null` when none is. */
  readonly scanStartedAt: Date | null;

  /** The checkpoint of the full scan in progress, `null` for its first page. */
  readonly scanCursor: string | null;

  /** When the last full scan that finished started, `null` before the first. */
  readonly lastFullScanAt: Date | null;
  // #endregion
}
