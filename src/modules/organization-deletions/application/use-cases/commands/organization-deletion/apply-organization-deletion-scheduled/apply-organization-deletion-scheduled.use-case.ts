import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';
import { FIRST_RETRY_CHECK_MS } from '../../../../../domain/policies/organization-deletion/retry-delay.policy.js';
import type { Clock } from '../../../../ports/outbound/time/organization-deletion/clock.port.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import type { ApplyOrganizationDeletionScheduledInput } from './apply-organization-deletion-scheduled.input.js';

/**
 * Applies `organization.deletion-scheduled.v1` (`asyncapi/organization-service.yaml`). The access
 * to the organization is already cut by organization-service's membership proof, so this records
 * the state by `deletionSequence` only, and does the housekeeping identity-service owes: whatever
 * the sequence applied, it enqueues once per `deletionId` the clearing of the session contexts that
 * hold the organization (`organization.session-clearance`), each with
 * `session.organization-changed.v1`; the recovery enqueues it again when it has not finished an
 * hour later. A scheduling of an organization deleted for good is dropped.
 * The personal API tokens are not revoked here: `apiTokenGeneration` fences them synchronously.
 * Runs in the tenant transaction the deduplicator of the kit opened for the event and joins it, so
 * the state, the clearance record and the job commit with the processed event id. Idempotent.
 */
export class ApplyOrganizationDeletionScheduled {
  // #region Constructor
  /** Binds the tenant transaction and the clock. */
  public constructor(
    private readonly unitOfWork: OrganizationDeletionsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Applies the scheduling. */
  public execute(input: ApplyOrganizationDeletionScheduledInput): Promise<void> {
    return this.unitOfWork.run(async (store: OrganizationDeletionStore): Promise<void> => {
      const current = await store.deletions.lock(input.organizationId);
      if (current.isDeleted) {
        return;
      }
      const next = current.applyScheduled(input.deletionSequence);
      if (next !== current) {
        await store.deletions.save(next);
      }
      const firstCheckAt = new Date(this.clock.now().getTime() + FIRST_RETRY_CHECK_MS);
      if (
        await store.deletions.recordClearance(input.organizationId, input.deletionId, firstCheckAt)
      ) {
        await store.jobs.enqueueSessionClearance(input.deletionId, input.deletionId);
      }
    });
  }
  // #endregion
}
