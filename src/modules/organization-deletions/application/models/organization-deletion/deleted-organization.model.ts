/** The tombstone of an organization deleted for good, as the export of organization-service lists it. */
export interface DeletedOrganization {
  // #region Properties
  /** The organization. */
  readonly organizationId: string;

  /** When the final deletion committed. */
  readonly deletedAt: Date;
  // #endregion
}
