import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import type { ApplyOrganizationDeletionCancelledInput } from './apply-organization-deletion-cancelled.input.js';

/**
 * Applies `organization.deletion-cancelled.v1`: identity-service has nothing to restore (a person
 * selects the organization again only if their session context was cleared, and the tokens
 * created before stay refused by their generation), so it records the state by
 * `deletionSequence` only, so that its own scheduling arriving later changes no state. Dropped for
 * an organization deleted for good. Runs in the tenant transaction of the deduplicator and joins
 * it. Idempotent.
 */
export class ApplyOrganizationDeletionCancelled {
  // #region Constructor
  /** Binds the tenant transaction. */
  public constructor(private readonly unitOfWork: OrganizationDeletionsUnitOfWork) {}
  // #endregion

  // #region Methods
  /** Applies the cancellation. */
  public execute(input: ApplyOrganizationDeletionCancelledInput): Promise<void> {
    return this.unitOfWork.run(async (store: OrganizationDeletionStore): Promise<void> => {
      const current = await store.deletions.lock(input.organizationId);
      const next = current.applyCancelled(input.deletionSequence);
      if (next !== current) {
        await store.deletions.save(next);
      }
    });
  }
  // #endregion
}
