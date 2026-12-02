/** A clearance of session contexts not finished, as the recovery finds it. */
export interface PendingClearance {
  // #region Properties
  /** The organization whose deletion was scheduled. */
  readonly organizationId: string;

  /** The scheduled deletion. */
  readonly deletionId: string;
  // #endregion
}
