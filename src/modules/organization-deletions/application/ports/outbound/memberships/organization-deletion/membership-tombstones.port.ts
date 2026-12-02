/**
 * The tombstones of the copy of the memberships, which the memberships module owns. Called in the
 * tenant transaction of the organization, it joins it.
 */
export interface MembershipTombstones {
  // #region Methods
  /** Records that the organization is deleted for good, so no late member event applies. */
  record(organizationId: string, deletedAt: Date): Promise<void>;
  // #endregion
}
