/** One batch of the memberships of an organization deleted for good. */
export interface EraseOrganizationMembershipsInput {
  // #region Properties
  /** The deleted organization, the one of the organization context of the caller. */
  readonly organizationId: string;

  /** The most memberships the batch deletes, at least 1. */
  readonly limit: number;
  // #endregion
}
