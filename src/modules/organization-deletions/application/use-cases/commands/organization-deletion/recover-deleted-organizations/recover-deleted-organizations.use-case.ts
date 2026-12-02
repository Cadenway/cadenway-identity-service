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

/** How long an erasure may stay unfinished before the recovery enqueues it again. */
const RESUME_AFTER_MS: number = 60 * 60_000;

/**
 * Recovers the final deletions this service missed and the erasures left unfinished. It reads the
 * export of organization-service (`GET /internal/v1/deleted-organizations`) page by page from the
 * stored cursor and applies each tombstone as `organization.deleted.v1` in the organization
 * context of that organization (a known one changes nothing), storing the cursor after each page.
 * At the end of the tombstones known at the read (`nextCursor: null`) it keeps the cursor of that
 * last page, read again by the next run, so a deletion committed after the read is not skipped.
 * Then it enqueues again, once per hour and organization, the erasure of each organization deleted
 * more than an hour ago whose erasure did not finish (a dead letter, a crash). The export is read
 * outside any transaction. Stops between pages once `signal` aborts; the next run resumes.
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
    let read: number = 0;
    let cursor: string | null = await this.recovery.readCursor();
    for (;;) {
      signal.throwIfAborted();
      const page: DeletedOrganizationPage = await this.exported.page(cursor, PAGE_SIZE);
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
        break;
      }
      cursor = page.nextCursor;
      await this.recovery.saveCursor(cursor);
    }
    const now: Date = this.clock.now();
    const unerased = await this.recovery.findUnerased(
      new Date(now.getTime() - RESUME_AFTER_MS),
      RESUME_LIMIT,
    );
    const occurrence: string = `resume:${now.toISOString().slice(0, 13)}`;
    for (const organizationId of unerased) {
      signal.throwIfAborted();
      await this.contexts.runIn(organizationId, () =>
        this.unitOfWork.run((store: OrganizationDeletionStore) =>
          store.jobs.enqueueErasure(occurrence),
        ),
      );
    }
    return { read, resumed: unerased.length };
  }
  // #endregion
}
