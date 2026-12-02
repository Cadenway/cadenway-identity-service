/** The sessions acting on an organization, which the sessions module owns. */
export interface OrganizationSessions {
  // #region Methods
  /**
   * Makes at most `limit` sessions open and acting on the organization, and not cleared yet for
   * the deletion `deletionId`, leave it, each with `session.organization-changed.v1` and its
   * clearance record, in a system transaction of their own, and returns how many.
   */
  clearBatch(organizationId: string, deletionId: string, limit: number): Promise<number>;

  /**
   * Settles at most `limit` sessions neither revoked nor expired that still name an organization
   * deleted for good, in a system transaction of their own: an idle one is closed for good, an
   * open one leaves the organization with its event. Returns how many.
   */
  endBatch(organizationId: string, limit: number): Promise<number>;
  // #endregion
}
