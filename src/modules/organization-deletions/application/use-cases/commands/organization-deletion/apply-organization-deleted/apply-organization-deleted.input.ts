/** A final deletion, from `organization.deleted.v1` or the export of organization-service. */
export interface ApplyOrganizationDeletedInput {
  // #region Properties
  /** The organization deleted for good, the one of the organization context. */
  readonly organizationId: string;

  /** The sequence of the final deletion, `null` when it comes from the export, which has none. */
  readonly deletionSequence: number | null;

  /** When the final deletion committed. */
  readonly deletedAt: Date;
  // #endregion
}
