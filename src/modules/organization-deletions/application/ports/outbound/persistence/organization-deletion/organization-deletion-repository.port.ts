import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';

/** The deletion state of an organization, in the tenant transaction of that organization. */
export interface OrganizationDeletionRepository {
  // #region Methods
  /**
   * Locks the deletion state of the organization until the transaction ends, starting one with no
   * transition applied when it has none yet.
   */
  lock(organizationId: string): Promise<OrganizationDeletion>;

  /** Writes the state of a deletion this transaction locked. */
  save(deletion: OrganizationDeletion): Promise<void>;

  /**
   * Records that the session contexts were cleared for this `deletionId`: `true` the first time,
   * `false` when it was already recorded.
   */
  recordClearance(organizationId: string, deletionId: string): Promise<boolean>;
  // #endregion
}
