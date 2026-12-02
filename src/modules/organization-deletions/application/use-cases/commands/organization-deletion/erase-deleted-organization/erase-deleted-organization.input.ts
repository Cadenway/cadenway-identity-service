/** The organization whose data is erased, from a job this service enqueued. */
export interface EraseDeletedOrganizationInput {
  // #region Properties
  /** The organization deleted for good, the one of the organization context. */
  readonly organizationId: string;
  // #endregion
}
