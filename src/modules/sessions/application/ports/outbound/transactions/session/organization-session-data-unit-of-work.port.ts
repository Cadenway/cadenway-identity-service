/**
 * The tenant data of the sessions module that belongs to an organization deleted for good: the
 * last choices that name it, its authentication policy and its realtime tickets.
 */
export interface OrganizationSessionDataUnitOfWork {
  // #region Methods
  /**
   * Deletes at most `limit` rows of each of those tables for the organization in one tenant
   * transaction of the organization context, and returns how many it deleted in all.
   */
  eraseBatch(organizationId: string, limit: number): Promise<number>;
  // #endregion
}
