/**
 * The durable jobs of the deletion of an organization, enqueued in the tenant transaction of the
 * organization: each exists if and only if that transaction commits.
 */
export interface OrganizationDeletionJobs {
  // #region Methods
  /** Enqueues the clearing of the session contexts of the organization once per `deletionId`. */
  enqueueSessionClearance(deletionId: string): Promise<void>;

  /** Enqueues the erasure of the data of the organization once per occurrence. */
  enqueueErasure(occurrence: string): Promise<void>;
  // #endregion
}
