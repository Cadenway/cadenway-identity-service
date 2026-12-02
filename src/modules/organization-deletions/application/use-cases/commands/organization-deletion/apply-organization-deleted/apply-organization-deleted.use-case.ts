import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';
import type { MembershipTombstones } from '../../../../ports/outbound/memberships/organization-deletion/membership-tombstones.port.js';
import type { Clock } from '../../../../ports/outbound/time/organization-deletion/clock.port.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import type { ApplyOrganizationDeletedInput } from './apply-organization-deleted.input.js';

/**
 * Applies the final deletion of an organization, from `organization.deleted.v1` or from a
 * tombstone of `GET /internal/v1/deleted-organizations`: final, it wins whatever was applied
 * before. In one tenant transaction of the organization it keeps the tombstone of the
 * organization (its deletion state and the tombstone of the copy of the memberships, so that no
 * later event of it changes anything) and enqueues the erasure of its data
 * (`organization.erasure`), which runs in resumable batches. A second application changes nothing.
 * From the event it joins the transaction of the deduplicator of the kit.
 */
export class ApplyOrganizationDeleted {
  // #region Constructor
  /** Binds the tenant transaction, the tombstones of the copy of the memberships and the clock. */
  public constructor(
    private readonly unitOfWork: OrganizationDeletionsUnitOfWork,
    private readonly membershipTombstones: MembershipTombstones,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Applies the final deletion. */
  public execute(input: ApplyOrganizationDeletedInput): Promise<void> {
    return this.unitOfWork.run(async (store: OrganizationDeletionStore): Promise<void> => {
      const current = await store.deletions.lock(input.organizationId);
      if (current.isDeleted) {
        return;
      }
      await store.deletions.save(
        current.applyDeleted(input.deletionSequence, input.deletedAt, this.clock.now()),
      );
      await this.membershipTombstones.record(input.organizationId, input.deletedAt);
      await store.jobs.enqueueErasure('erasure');
    });
  }
  // #endregion
}
