/**
 * The organizations deleted for good, as the copy of the memberships knows them, and the erasure
 * of their memberships. Each method runs in the tenant transaction of the organization context
 * and joins the one of its caller.
 */
export interface DeletedOrganizationsUnitOfWork {
  // #region Methods
  /** Whether the copy keeps a tombstone of the organization. */
  isDeleted(organizationId: string): Promise<boolean>;

  /** Records the tombstone of the organization once; a second record changes nothing. */
  record(organizationId: string, deletedAt: Date): Promise<void>;

  /** Deletes at most `limit` memberships of the organization and returns how many it deleted. */
  eraseMemberships(organizationId: string, limit: number): Promise<number>;
  // #endregion
}
