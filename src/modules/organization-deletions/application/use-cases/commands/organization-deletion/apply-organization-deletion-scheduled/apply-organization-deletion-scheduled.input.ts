/** An `organization.deletion-scheduled.v1`, validated against its AsyncAPI schema. */
export interface ApplyOrganizationDeletionScheduledInput {
  // #region Properties
  /** The organization whose deletion was scheduled, the one of the envelope. */
  readonly organizationId: string;

  /** The scheduled deletion. */
  readonly deletionId: string;

  /** The position of the scheduling among the deletion transitions of the organization. */
  readonly deletionSequence: number;
  // #endregion
}
