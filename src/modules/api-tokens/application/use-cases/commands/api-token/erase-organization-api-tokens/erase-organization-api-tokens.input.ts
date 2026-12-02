/** One batch of the personal API tokens of an organization deleted for good. */
export interface EraseOrganizationApiTokensInput {
  // #region Properties
  /** The deleted organization, the one of the organization context of the caller. */
  readonly organizationId: string;

  /** The most tokens the batch deletes, at least 1. */
  readonly limit: number;
  // #endregion
}
