/** One batch of the sessions that still name an organization deleted for good. */
export interface EndOrganizationSessionsInput {
  // #region Properties
  /** The organization deleted for good. */
  readonly organizationId: string;

  /** The most sessions the batch ends or clears, at least 1. */
  readonly limit: number;
  // #endregion
}
