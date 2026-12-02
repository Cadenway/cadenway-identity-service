/** What one run of the recovery did. */
export interface RecoverDeletedOrganizationsOutput {
  // #region Properties
  /** Unfinished erasures enqueued again. */
  readonly resumed: number;

  /** Tombstones read from the export, already known ones included. */
  readonly read: number;

  /** Whether organization-service refused the stored cursor, so the export was read from the start. */
  readonly restarted: boolean;
  // #endregion
}
