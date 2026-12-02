import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';
import type { OrganizationContexts } from '../../../../ports/outbound/context/organization-deletion/organization-contexts.port.js';
import type { OrganizationSessions } from '../../../../ports/outbound/sessions/organization-deletion/organization-sessions.port.js';
import type { Clock } from '../../../../ports/outbound/time/organization-deletion/clock.port.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import type { ClearScheduledOrganizationSessionsInput } from './clear-scheduled-organization-sessions.input.js';

/** Sessions cleared per system transaction. */
const BATCH_SIZE: number = 100;

/**
 * Carries out the clearance of the session contexts of one scheduled deletion, keyed by its
 * `deletionId` (`organization_session_clearances`), in the organization context of the job. A
 * clearance already completed, or never recorded, does nothing, so a job delivered again after
 * its end emits nothing. A retry after a failure continues: each session cleared is recorded for
 * the deletion with its event, and a batch skips the sessions already recorded, so none gets a
 * second `session.organization-changed.v1` and one that chose the organization again since keeps
 * it. Its end is recorded once every batch is done.
 */
export class ClearScheduledOrganizationSessions {
  // #region Constructor
  /** Binds the state, the clearing, the clock and the organization contexts. */
  public constructor(
    private readonly unitOfWork: OrganizationDeletionsUnitOfWork,
    private readonly sessions: OrganizationSessions,
    private readonly clock: Clock,
    private readonly contexts: OrganizationContexts,
  ) {}
  // #endregion

  // #region Methods
  /** Clears the sessions of the deletion once; resolves with the count cleared by this run. */
  public execute(
    input: ClearScheduledOrganizationSessionsInput,
    signal: AbortSignal,
  ): Promise<number> {
    return this.contexts.runIn(input.organizationId, () => this.clear(input, signal));
  }

  /** Clears in the organization context of the organization. */
  private async clear(
    input: ClearScheduledOrganizationSessionsInput,
    signal: AbortSignal,
  ): Promise<number> {
    const status = await this.unitOfWork.run(
      (store: OrganizationDeletionStore): Promise<'pending' | 'completed' | 'missing'> =>
        store.deletions.lockClearance(input.organizationId, input.deletionId),
    );
    if (status !== 'pending') {
      return 0;
    }
    let cleared: number = 0;
    let count: number;
    do {
      signal.throwIfAborted();
      count = await this.sessions.clearBatch(input.organizationId, input.deletionId, BATCH_SIZE);
      cleared += count;
    } while (count === BATCH_SIZE);
    await this.unitOfWork.run((store: OrganizationDeletionStore): Promise<void> =>
      store.deletions.completeClearance(input.organizationId, input.deletionId, this.clock.now()),
    );
    return cleared;
  }
  // #endregion
}
