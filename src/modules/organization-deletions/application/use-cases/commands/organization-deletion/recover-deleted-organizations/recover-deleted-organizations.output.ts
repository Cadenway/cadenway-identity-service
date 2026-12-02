/** What one run of the recovery did. */
export interface RecoverDeletedOrganizationsOutput {
  // #region Properties
  /** Tombstones read from the export, already known ones included. */
  readonly read: number;

  /** Unfinished erasures enqueued again. */
  readonly resumed: number;
  // #endregion
}
