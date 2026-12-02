import { OrganizationDeletion } from '../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OrganizationDeletionState } from '../../../../domain/value-objects/organization-deletion/organization-deletion-state.value-object.js';
import type { ClearanceAttempts } from '../../../models/organization-deletion/clearance-attempts.model.js';
import type { PendingClearance } from '../../../models/organization-deletion/pending-clearance.model.js';
import type { DeletionRecoveryState } from '../../../models/organization-deletion/deletion-recovery-state.model.js';
import type { DeletedOrganizationPage } from '../../../models/organization-deletion/deleted-organization-page.model.js';
import type { OrganizationDeletionStore } from '../../../models/organization-deletion/organization-deletion-store.model.js';
import type { OrganizationContexts } from '../../../ports/outbound/context/organization-deletion/organization-contexts.port.js';
import type { DeletedOrganizations } from '../../../ports/outbound/organization/organization-deletion/deleted-organizations.port.js';
import type { DeletionRecoveryUnitOfWork } from '../../../ports/outbound/transactions/organization-deletion/deletion-recovery-unit-of-work.port.js';
import type { OrganizationDeletionsUnitOfWork } from '../../../ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';

/** A clearance row of the fake. */
export interface FakeClearance {
  // #region Properties
  /** When it finished. */
  readonly completedAt: Date | null;

  /** Attempts of the recovery. */
  readonly attempts: number;

  /** Next check of the recovery. */
  readonly nextAttemptAt: Date | null;
  // #endregion
}

/** A job the fake enqueued: its queue, its organization and its occurrence key. */
export interface EnqueuedJob {
  // #region Properties
  /** `session-clearance` or `erasure`. */
  readonly kind: 'session-clearance' | 'erasure';

  /** The organization of the transaction. */
  readonly organizationId: string;

  /** The occurrence key. */
  readonly occurrence: string;
  // #endregion
}

/**
 * A fake `OrganizationDeletionsUnitOfWork` over an in-memory table, bound to the organization of
 * the current fake context and committed only when the work resolves; a job is kept once per
 * organization, queue and occurrence, as the kit keys it.
 */
export class InMemoryOrganizationDeletions implements OrganizationDeletionsUnitOfWork {
  // #region Properties
  /** Committed states by organization. */
  public states: Map<string, OrganizationDeletionState> = new Map<
    string,
    OrganizationDeletionState
  >();

  /** Committed clearances by `<organizationId>/<deletionId>`. */
  public clearances: Map<string, FakeClearance> = new Map<string, FakeClearance>();

  /** Committed jobs. */
  public jobs: EnqueuedJob[] = [];

  /** The organization of the current fake context, set by `FakeOrganizationContexts`. */
  public organizationId: string | null = null;
  // #endregion

  // #region Methods
  /** Runs the work on copies of the rows, committed when it resolves. */
  public async run<TResult>(
    work: (store: OrganizationDeletionStore) => Promise<TResult>,
  ): Promise<TResult> {
    const organizationId = this.organizationId;
    if (organizationId === null) {
      throw new Error('A tenant transaction needs an organization context.');
    }
    const states = new Map(this.states);
    const clearances = new Map(this.clearances);
    const jobs = [...this.jobs];
    const enqueue = (kind: EnqueuedJob['kind'], occurrence: string): Promise<void> => {
      if (
        !jobs.some(
          (job) =>
            job.kind === kind &&
            job.organizationId === organizationId &&
            job.occurrence === occurrence,
        )
      ) {
        jobs.push({ kind, organizationId, occurrence });
      }
      return Promise.resolve();
    };
    const result = await work({
      deletions: {
        lock: (id: string): Promise<OrganizationDeletion> => {
          if (id !== organizationId) {
            throw new Error('The fake row-level security hides another organization.');
          }
          const state = states.get(id) ?? OrganizationDeletion.start(id).snapshot;
          states.set(id, state);
          return Promise.resolve(OrganizationDeletion.restore(state));
        },
        save: (deletion: OrganizationDeletion): Promise<void> => {
          states.set(deletion.snapshot.organizationId, deletion.snapshot);
          return Promise.resolve();
        },
        recordClearance: (id: string, deletionId: string, firstCheckAt: Date): Promise<boolean> => {
          const key = `${id}/${deletionId}`;
          const inserted = !clearances.has(key);
          if (inserted) {
            clearances.set(key, { completedAt: null, attempts: 0, nextAttemptAt: firstCheckAt });
          }
          return Promise.resolve(inserted);
        },
        lockClearance: (
          id: string,
          deletionId: string,
        ): Promise<'pending' | 'completed' | 'missing'> => {
          const clearance = clearances.get(`${id}/${deletionId}`);
          if (clearance === undefined) {
            return Promise.resolve('missing');
          }
          return Promise.resolve(clearance.completedAt === null ? 'pending' : 'completed');
        },
        completeClearance: (id: string, deletionId: string, now: Date): Promise<void> => {
          const key = `${id}/${deletionId}`;
          const clearance = clearances.get(key);
          if (clearance?.completedAt === null) {
            clearances.set(key, { ...clearance, completedAt: now, nextAttemptAt: null });
          }
          return Promise.resolve();
        },
        lockPendingClearance: (
          id: string,
          deletionId: string,
        ): Promise<ClearanceAttempts | null> => {
          const clearance = clearances.get(`${id}/${deletionId}`);
          return Promise.resolve(
            clearance?.completedAt !== null || clearance.nextAttemptAt === null
              ? null
              : { attempts: clearance.attempts, nextAttemptAt: clearance.nextAttemptAt },
          );
        },
        saveClearanceAttempt: (
          id: string,
          deletionId: string,
          attempts: ClearanceAttempts,
        ): Promise<void> => {
          const key = `${id}/${deletionId}`;
          const clearance = clearances.get(key);
          if (clearance?.completedAt === null) {
            clearances.set(key, { ...clearance, ...attempts });
          }
          return Promise.resolve();
        },
      },
      jobs: {
        enqueueSessionClearance: (_deletionId: string, occurrence: string): Promise<void> =>
          enqueue('session-clearance', occurrence),
        enqueueErasure: (occurrence: string): Promise<void> => enqueue('erasure', occurrence),
      },
    });
    this.states = states;
    this.clearances = clearances;
    this.jobs = jobs;
    return result;
  }
  // #endregion
}

/** Sets the organization of the fake transactions while work runs. */
export class FakeOrganizationContexts implements OrganizationContexts {
  // #region Constructor
  /** Binds the fake transactions. */
  public constructor(private readonly deletions: InMemoryOrganizationDeletions) {}
  // #endregion

  // #region Methods
  /** Runs the work in the context of the organization. */
  public async runIn<TResult>(
    organizationId: string,
    work: () => Promise<TResult>,
  ): Promise<TResult> {
    const previous = this.deletions.organizationId;
    this.deletions.organizationId = organizationId;
    try {
      return await work();
    } finally {
      this.deletions.organizationId = previous;
    }
  }
  // #endregion
}

/** A fake export: pages keyed by the cursor that reads them (`start` for the first). */
export class FakeDeletedOrganizations implements DeletedOrganizations {
  // #region Properties
  /** The pages by cursor. */
  public readonly pages: Map<string, DeletedOrganizationPage> = new Map<
    string,
    DeletedOrganizationPage
  >();

  /** The cursors read, in order. */
  public readonly reads: (string | null)[] = [];

  /** The cursors organization-service refuses (`400 request.invalid`). */
  public readonly rejected: Set<string> = new Set<string>();
  // #endregion

  // #region Methods
  /** Answers the page of the cursor, an empty last page when unknown, or refuses the cursor. */
  public page(cursor: string | null): Promise<DeletedOrganizationPage | 'cursor-rejected'> {
    this.reads.push(cursor);
    if (cursor !== null && this.rejected.has(cursor)) {
      return Promise.resolve('cursor-rejected');
    }
    return Promise.resolve(this.pages.get(cursor ?? 'start') ?? { items: [], nextCursor: null });
  }
  // #endregion
}

/** A fake recovery table over the fake deletion states. */
export class InMemoryDeletionRecovery implements DeletionRecoveryUnitOfWork {
  // #region Properties
  /** The stored cursor of the tail. */
  public cursor: string | null = null;

  /** When the full scan in progress started. */
  public scanStartedAt: Date | null = null;

  /** The checkpoint of the full scan in progress. */
  public scanCursor: string | null = null;

  /** When the last full scan that finished started. */
  public lastFullScanAt: Date | null = null;
  // #endregion

  // #region Constructor
  /** Binds the fake deletion states. */
  public constructor(private readonly deletions: InMemoryOrganizationDeletions) {}
  // #endregion

  // #region Methods
  /** Reads where the recovery stands. */
  public readState(): Promise<DeletionRecoveryState> {
    return Promise.resolve({
      cursor: this.cursor,
      scanStartedAt: this.scanStartedAt,
      scanCursor: this.scanCursor,
      lastFullScanAt: this.lastFullScanAt,
    });
  }

  /** Stores the cursor of the tail. */
  public saveCursor(cursor: string | null): Promise<void> {
    this.cursor = cursor;
    return Promise.resolve();
  }

  /** Starts a full scan. */
  public startFullScan(startedAt: Date): Promise<void> {
    this.scanStartedAt = startedAt;
    this.scanCursor = null;
    return Promise.resolve();
  }

  /** Stores the checkpoint of the full scan. */
  public saveScanCursor(cursor: string | null): Promise<void> {
    this.scanCursor = cursor;
    return Promise.resolve();
  }

  /** Ends the full scan. */
  public finishFullScan(): Promise<void> {
    if (this.scanStartedAt !== null) {
      this.lastFullScanAt = this.scanStartedAt;
    }
    this.scanStartedAt = null;
    this.scanCursor = null;
    return Promise.resolve();
  }

  /** Lists the pending clearances due at the instant, of organizations not deleted for good. */
  public findClearancesDue(now: Date, limit: number): Promise<PendingClearance[]> {
    return Promise.resolve(
      [...this.deletions.clearances.entries()]
        .filter(
          ([key, clearance]) =>
            clearance.completedAt === null &&
            clearance.nextAttemptAt !== null &&
            clearance.nextAttemptAt.getTime() <= now.getTime() &&
            (this.deletions.states.get(key.split('/')[0] ?? '')?.deletedAt ?? null) === null,
        )
        .slice(0, limit)
        .map(([key]) => {
          const [organizationId = '', deletionId = ''] = key.split('/');
          return { organizationId, deletionId };
        }),
    );
  }

  /** Lists the unfinished erasures due at the instant, the earliest due first. */
  public findErasuresDue(now: Date, limit: number): Promise<string[]> {
    return Promise.resolve(
      [...this.deletions.states.values()]
        .filter(
          (state) =>
            state.deletedAt !== null &&
            state.erasedAt === null &&
            state.nextErasureAt !== null &&
            state.nextErasureAt.getTime() <= now.getTime(),
        )
        .sort(
          (left, right) =>
            (left.nextErasureAt?.getTime() ?? 0) - (right.nextErasureAt?.getTime() ?? 0),
        )
        .slice(0, limit)
        .map((state) => state.organizationId),
    );
  }
  // #endregion
}
