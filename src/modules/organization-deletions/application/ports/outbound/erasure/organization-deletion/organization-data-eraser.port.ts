/**
 * One kind of data of an organization deleted for good that another module of this service owns
 * (its memberships, its personal API tokens, its session data, its SAML data). Each call runs in
 * the tenant transaction of the organization context.
 */
export interface OrganizationDataEraser {
  // #region Methods
  /** Deletes one bounded batch and returns how many rows it deleted, `0` once nothing is left. */
  eraseBatch(organizationId: string, limit: number): Promise<number>;
  // #endregion
}
