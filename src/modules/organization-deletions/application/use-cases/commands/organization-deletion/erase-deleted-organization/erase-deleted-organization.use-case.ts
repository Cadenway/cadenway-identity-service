import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';
import type { OrganizationDataEraser } from '../../../../ports/outbound/erasure/organization-deletion/organization-data-eraser.port.js';
import type { OrganizationContexts } from '../../../../ports/outbound/context/organization-deletion/organization-contexts.port.js';
import type { OrganizationSessions } from '../../../../ports/outbound/sessions/organization-deletion/organization-sessions.port.js';
import type { Clock } from '../../../../ports/outbound/time/organization-deletion/clock.port.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import type { EraseDeletedOrganizationInput } from './erase-deleted-organization.input.js';

/** Sessions settled per system transaction. */
const SESSION_BATCH_SIZE: number = 100;

/** Rows each eraser deletes per tenant transaction. */
const BATCH_SIZE: number = 500;

/**
 * Erases the data of an organization deleted for good (`organization.deleted.v1`, best effort, no
 * acknowledgement in this version): first the sessions that still name it are settled (an idle
 * one closed for good, so losing the authentication policy can never revive it; an open one made to
 * leave the organization), then each
 * eraser deletes its rows in bounded batches, each in its own tenant transaction of the
 * organization, in the order given (the personal API tokens first), until a batch deletes nothing;
 * last, the deletion state records the erasure. Emits no event per erased row. Idempotent and
 * resumable: a retry after a failure or an abort starts again from what is left, and an
 * organization not deleted for good, or already erased, is left alone. Stops between batches once
 * `signal` aborts. Runs in the organization context of the organization, which its job carries.
 */
export class EraseDeletedOrganization {
  // #region Constructor
  /** Binds the state, the sessions, the erasers, the clock and the organization contexts. */
  public constructor(
    private readonly unitOfWork: OrganizationDeletionsUnitOfWork,
    private readonly sessions: OrganizationSessions,
    private readonly erasers: readonly OrganizationDataEraser[],
    private readonly clock: Clock,
    private readonly contexts: OrganizationContexts,
  ) {}
  // #endregion

  // #region Methods
  /** Erases the data of the organization; `false` when there was nothing to erase. */
  public execute(input: EraseDeletedOrganizationInput, signal: AbortSignal): Promise<boolean> {
    return this.contexts.runIn(input.organizationId, () => this.erase(input, signal));
  }

  /** Erases in the organization context of the organization. */
  private async erase(input: EraseDeletedOrganizationInput, signal: AbortSignal): Promise<boolean> {
    const pending = await this.unitOfWork.run(
      async (store: OrganizationDeletionStore): Promise<boolean> => {
        const deletion = await store.deletions.lock(input.organizationId);
        return deletion.isDeleted && deletion.snapshot.erasedAt === null;
      },
    );
    if (!pending) {
      return false;
    }
    let settled: number;
    do {
      signal.throwIfAborted();
      settled = await this.sessions.endBatch(input.organizationId, SESSION_BATCH_SIZE);
    } while (settled === SESSION_BATCH_SIZE);
    for (const eraser of this.erasers) {
      let count: number;
      do {
        signal.throwIfAborted();
        count = await eraser.eraseBatch(input.organizationId, BATCH_SIZE);
      } while (count > 0);
    }
    await this.unitOfWork.run(async (store: OrganizationDeletionStore): Promise<void> => {
      const deletion = await store.deletions.lock(input.organizationId);
      const erased = deletion.markErased(this.clock.now());
      if (erased !== deletion) {
        await store.deletions.save(erased);
      }
    });
    return true;
  }
  // #endregion
}
