/** What one run of the recovery did. */
export interface RecoverDeletedOrganizationsOutput {
  // #region Properties
  /** Unfinished erasures enqueued again. */
  readonly resumed: number;

  /** Tombstones read from the tail of the export, already known ones included. */
  readonly read: number;

  /** Tombstones read by the full scan of this run, `0` when none ran. */
  readonly scanned: number;

  /** Whether organization-service refused the stored cursor, so the export was read from the start. */
  readonly restarted: boolean;
  // #endregion
}
