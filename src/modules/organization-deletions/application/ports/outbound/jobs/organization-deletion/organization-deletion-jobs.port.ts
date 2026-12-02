/**
 * The durable jobs of the deletion of an organization, enqueued in the tenant transaction of the
 * organization: each exists if and only if that transaction commits.
 */
export interface OrganizationDeletionJobs {
  // #region Methods
  /**
   * Enqueues the clearing of the session contexts of the organization for `deletionId` once per
   * occurrence: the `deletionId` itself at the scheduling, `clearance:<deletionId>:attempt:<n>`
   * for an attempt of the recovery.
   */
  enqueueSessionClearance(deletionId: string, occurrence: string): Promise<void>;

  /** Enqueues the erasure of the data of the organization once per occurrence. */
  enqueueErasure(occurrence: string): Promise<void>;
  // #endregion
}
