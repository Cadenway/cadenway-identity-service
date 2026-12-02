import type { DeletedOrganizationPage } from '../../../../models/organization-deletion/deleted-organization-page.model.js';
import type { OrganizationDeletionStore } from '../../../../models/organization-deletion/organization-deletion-store.model.js';
import type { OrganizationContexts } from '../../../../ports/outbound/context/organization-deletion/organization-contexts.port.js';
import type { DeletedOrganizations } from '../../../../ports/outbound/organization/organization-deletion/deleted-organizations.port.js';
import type { Clock } from '../../../../ports/outbound/time/organization-deletion/clock.port.js';
import type { DeletionRecoveryUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/deletion-recovery-unit-of-work.port.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import type { ApplyOrganizationDeleted } from '../apply-organization-deleted/apply-organization-deleted.use-case.js';
import type { RecoverDeletedOrganizationsOutput } from './recover-deleted-organizations.output.js';

/** Tombstones read per page, the maximum of the export. */
const PAGE_SIZE: number = 100;

/** Unfinished erasures enqueued again per run. */
const RESUME_LIMIT: number = 100;

/**
 * Recovers the erasures left unfinished and the final deletions this service missed.
 *
 * First, without the export, it enqueues again each erasure whose next attempt is due
 * (`OrganizationDeletion.retryErasure`: an hour after the deletion, then after a delay that
 * doubles up to a day), so an unavailable organization-service never holds the erasures back and
 * an erasure that keeps failing never holds back the others.
 *
 * Then it reads the export of organization-service (`GET /internal/v1/deleted-organizations`) page
 * by page from the stored cursor and applies each tombstone as `organization.deleted.v1` in the
 * organization context of that organization (a known one changes nothing), storing the cursor after
 * each page. At the end of the tombstones known at the read (`nextCursor: null`) it keeps the cursor
 * of that last page, read again by the next run. A stored cursor that organization-service refuses
 * is dropped and the export read again from its first page, once per run, which the output says.
 * The export is read outside any transaction. Stops between steps once `signal` aborts; the next
 * run resumes.
 */
export class RecoverDeletedOrganizations {
  // #region Constructor
  /** Binds the export, the cursor, the state and the contexts. */
  public constructor(
    private readonly exported: DeletedOrganizations,
    private readonly recovery: DeletionRecoveryUnitOfWork,
    private readonly applyDeleted: ApplyOrganizationDeleted,
    private readonly unitOfWork: OrganizationDeletionsUnitOfWork,
    private readonly contexts: OrganizationContexts,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Runs one recovery. */
  public async execute(signal: AbortSignal): Promise<RecoverDeletedOrganizationsOutput> {
    const resumed = await this.resumeErasures(signal);
    const stored: string | null = await this.recovery.readCursor();
    const read: number | 'cursor-rejected' = await this.readExport(stored, signal);
    if (read !== 'cursor-rejected') {
      return { resumed, read, restarted: false };
    }
    await this.recovery.saveCursor(null);
    const again: number | 'cursor-rejected' = await this.readExport(null, signal);
    if (again === 'cursor-rejected') {
      throw new Error('organization-service refused the first page of its export.');
    }
    return { resumed, read: again, restarted: true };
  }

  /** Enqueues again the erasures whose next attempt is due. */
  private async resumeErasures(signal: AbortSignal): Promise<number> {
    const now: Date = this.clock.now();
    let resumed: number = 0;
    for (const organizationId of await this.recovery.findErasuresDue(now, RESUME_LIMIT)) {
      signal.throwIfAborted();
      const enqueued = await this.contexts.runIn(organizationId, () =>
        this.unitOfWork.run(async (store: OrganizationDeletionStore): Promise<boolean> => {
          const deletion = await store.deletions.lock(organizationId);
          if (!deletion.isErasureDueAt(now)) {
            return false;
          }
          const retried = deletion.retryErasure(now);
          await store.deletions.save(retried);
          await store.jobs.enqueueErasure(`retry:${String(retried.snapshot.erasureAttempts)}`);
          return true;
        }),
      );
      resumed += enqueued ? 1 : 0;
    }
    return resumed;
  }

  /**
   * Reads the export from `cursor` to its end and applies each tombstone; `cursor-rejected` when
   * organization-service refuses a cursor on the way.
   */
  private async readExport(
    start: string | null,
    signal: AbortSignal,
  ): Promise<number | 'cursor-rejected'> {
    let read: number = 0;
    let cursor: string | null = start;
    for (;;) {
      signal.throwIfAborted();
      const page: DeletedOrganizationPage | 'cursor-rejected' = await this.exported.page(
        cursor,
        PAGE_SIZE,
      );
      if (page === 'cursor-rejected') {
        return page;
      }
      for (const item of page.items) {
        await this.contexts.runIn(item.organizationId, () =>
          this.applyDeleted.execute({
            organizationId: item.organizationId,
            deletionSequence: null,
            deletedAt: item.deletedAt,
          }),
        );
      }
      read += page.items.length;
      if (page.nextCursor === null) {
        return read;
      }
      cursor = page.nextCursor;
      await this.recovery.saveCursor(cursor);
    }
  }
  // #endregion
}
