/**
 * The SAML data of an organization deleted for good: the links of accounts to its SAML
 * connections and its assertion replay markers.
 */
export interface OrganizationSamlDataUnitOfWork {
  // #region Methods
  /**
   * Deletes at most `limit` rows of each table for the organization in one tenant transaction of
   * the organization context, and returns how many it deleted in all.
   */
  eraseBatch(organizationId: string, limit: number): Promise<number>;
  // #endregion
}
