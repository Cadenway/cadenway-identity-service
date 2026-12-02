/** An `organization.deletion-cancelled.v1`, validated against its AsyncAPI schema. */
export interface ApplyOrganizationDeletionCancelledInput {
  // #region Properties
  /** The organization whose deletion was cancelled, the one of the envelope. */
  readonly organizationId: string;

  /** The position of the cancellation among the deletion transitions of the organization. */
  readonly deletionSequence: number;
  // #endregion
}
