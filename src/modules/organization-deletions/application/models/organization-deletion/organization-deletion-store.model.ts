import type { OrganizationDeletionJobs } from '../../ports/outbound/jobs/organization-deletion/organization-deletion-jobs.port.js';
import type { OrganizationDeletionRepository } from '../../ports/outbound/persistence/organization-deletion/organization-deletion-repository.port.js';

/** The adapters a tenant transaction of the module binds to itself. */
export interface OrganizationDeletionStore {
  // #region Properties
  /** The deletion state. */
  readonly deletions: OrganizationDeletionRepository;

  /** The jobs enqueued with the state. */
  readonly jobs: OrganizationDeletionJobs;
  // #endregion
}
