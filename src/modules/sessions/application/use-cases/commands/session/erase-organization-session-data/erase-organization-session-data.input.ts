/** One batch of the session data of an organization deleted for good. */
export interface EraseOrganizationSessionDataInput {
  // #region Properties
  /** The deleted organization, the one of the organization context of the caller. */
  readonly organizationId: string;

  /** The most rows the batch deletes from each table, at least 1. */
  readonly limit: number;
  // #endregion
}
