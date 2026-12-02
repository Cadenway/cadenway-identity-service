/** The clearance a job of `organization.session-clearance` carries out. */
export interface ClearScheduledOrganizationSessionsInput {
  // #region Properties
  /** The organization whose deletion was scheduled, the one of the job. */
  readonly organizationId: string;

  /** The scheduled deletion, the key of its clearance. */
  readonly deletionId: string;
  // #endregion
}
