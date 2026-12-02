/** One batch of the sessions that act on an organization whose deletion was scheduled. */
export interface ClearOrganizationSessionsInput {
  // #region Properties
  /** The organization the sessions leave. */
  readonly organizationId: string;

  /** The scheduled deletion the sessions leave the organization for. */
  readonly deletionId: string;

  /** The most sessions the batch clears, at least 1. */
  readonly limit: number;
  // #endregion
}
