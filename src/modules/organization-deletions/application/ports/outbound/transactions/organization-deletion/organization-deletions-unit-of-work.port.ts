import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';

/**
 * One tenant transaction of the organization of the context. Called inside the transaction the
 * deduplicator of the kit opened for an event of that organization, it joins it.
 */
export interface OrganizationDeletionsUnitOfWork {
  // #region Methods
  /** Runs `work` in the transaction; commits when it resolves. */
  run<TResult>(work: (store: OrganizationDeletionStore) => Promise<TResult>): Promise<TResult>;
  // #endregion
}
