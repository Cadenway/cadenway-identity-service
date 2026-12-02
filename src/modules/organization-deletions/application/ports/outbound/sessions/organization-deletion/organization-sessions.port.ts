/** The sessions acting on an organization, which the sessions module owns. */
export interface OrganizationSessions {
  // #region Methods
  /**
   * Makes at most `limit` sessions acting on the organization leave it, each with
   * `session.organization-changed.v1`, in a system transaction of their own, and returns how many.
   */
  clearBatch(organizationId: string, limit: number): Promise<number>;
  // #endregion
}
