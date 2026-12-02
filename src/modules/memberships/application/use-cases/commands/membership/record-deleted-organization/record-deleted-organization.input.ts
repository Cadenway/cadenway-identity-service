/** An organization deleted for good, as `organization.deleted.v1` or its tombstone tells it. */
export interface RecordDeletedOrganizationInput {
  // #region Properties
  /** The deleted organization, the one of the organization context of the caller. */
  readonly organizationId: string;

  /** When the final deletion committed. */
  readonly deletedAt: Date;
  // #endregion
}
