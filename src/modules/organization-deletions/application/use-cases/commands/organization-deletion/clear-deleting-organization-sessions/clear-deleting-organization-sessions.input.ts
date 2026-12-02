/** The organization whose sessions leave it, from a job this service enqueued. */
export interface ClearDeletingOrganizationSessionsInput {
  // #region Properties
  /** The organization whose deletion was scheduled. */
  readonly organizationId: string;
  // #endregion
}
