import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { and, asc, eq, isNotNull, isNull, lte, notExists, sql } from 'drizzle-orm';

import type { PendingClearance } from '../../../../../application/models/organization-deletion/pending-clearance.model.js';
import type { DeletionRecoveryState } from '../../../../../application/models/organization-deletion/deletion-recovery-state.model.js';
import type { DeletionRecoveryUnitOfWork } from '../../../../../application/ports/outbound/transactions/organization-deletion/deletion-recovery-unit-of-work.port.js';
import clearances from '../../schemas/organization-deletion/organization-session-clearance.schema.js';
import recoveries from '../../schemas/organization-deletion/organization-deletion-recovery.schema.js';
import states from '../../schemas/organization-deletion/organization-deletion-state.schema.js';

/** The key of the row of the recovery from the export of organization-service. */
const RECOVERY_ID: string = 'deleted-organizations';

/**
 * `DeletionRecoveryUnitOfWork` on the system runner, a reviewed exception bounded to the row of
 * the recovery, named by its key, and to the ids of the deleted organizations whose erasure did
 * not finish, read across organizations through the partial index on `next_erasure_at`. Each call is
 * one short system transaction of its own.
 */
export class SystemDeletionRecoveryUnitOfWork implements DeletionRecoveryUnitOfWork {
  // #region Constructor
  /** Binds the system runner of the kit. */
  public constructor(private readonly runner: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Reads the row of the recovery by its key. */
  public readState(): Promise<DeletionRecoveryState> {
    return this.runner.run(async ({ db }): Promise<DeletionRecoveryState> => {
      const rows = await db
        .select({
          cursor: recoveries.cursor,
          scanStartedAt: recoveries.scanStartedAt,
          scanCursor: recoveries.scanCursor,
          lastFullScanAt: recoveries.lastFullScanAt,
        })
        .from(recoveries)
        .where(eq(recoveries.id, RECOVERY_ID))
        .limit(1);
      return (
        rows[0] ?? { cursor: null, scanStartedAt: null, scanCursor: null, lastFullScanAt: null }
      );
    });
  }

  /** Stores the cursor of the tail. */
  public saveCursor(cursor: string | null): Promise<void> {
    return this.upsert({ cursor });
  }

  /** Starts a full scan from the first page. */
  public startFullScan(startedAt: Date): Promise<void> {
    return this.upsert({ scanStartedAt: startedAt, scanCursor: null });
  }

  /** Stores the checkpoint of the full scan in progress, whose row the start inserted. */
  public saveScanCursor(cursor: string | null): Promise<void> {
    return this.runner.run(async ({ db }): Promise<void> => {
      await db
        .update(recoveries)
        .set({ scanCursor: cursor, updatedAt: sql`now()` })
        .where(and(eq(recoveries.id, RECOVERY_ID), isNotNull(recoveries.scanStartedAt)));
    });
  }

  /** Ends the full scan, recording its start as the last full scan. */
  public finishFullScan(): Promise<void> {
    return this.runner.run(async ({ db }): Promise<void> => {
      await db
        .update(recoveries)
        .set({
          lastFullScanAt: sql`${recoveries.scanStartedAt}`,
          scanStartedAt: null,
          scanCursor: null,
          updatedAt: sql`now()`,
        })
        .where(and(eq(recoveries.id, RECOVERY_ID), isNotNull(recoveries.scanStartedAt)));
    });
  }

  /**
   * Lists the unfinished erasures whose next attempt is due, the earliest first, so an erasure
   * that keeps failing, pushed back further at each attempt, never holds back the others.
   */
  public findErasuresDue(now: Date, limit: number): Promise<string[]> {
    return this.runner.run(async ({ db }): Promise<string[]> => {
      const rows = await db
        .select({ organizationId: states.organizationId })
        .from(states)
        .where(
          and(isNotNull(states.deletedAt), isNull(states.erasedAt), lte(states.nextErasureAt, now)),
        )
        .orderBy(asc(states.nextErasureAt), asc(states.organizationId))
        .limit(limit);
      return rows.map((row) => row.organizationId);
    });
  }

  /**
   * Lists the clearances not finished whose next check is due, of organizations not deleted for
   * good, the earliest due first, through the partial index on `next_attempt_at`.
   */
  public findClearancesDue(now: Date, limit: number): Promise<PendingClearance[]> {
    return this.runner.run(async ({ db }): Promise<PendingClearance[]> => {
      const rows = await db
        .select({ organizationId: clearances.organizationId, deletionId: clearances.deletionId })
        .from(clearances)
        .where(
          and(
            isNull(clearances.completedAt),
            lte(clearances.nextAttemptAt, now),
            notExists(
              db
                .select({ organizationId: states.organizationId })
                .from(states)
                .where(
                  and(
                    eq(states.organizationId, clearances.organizationId),
                    isNotNull(states.deletedAt),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(clearances.nextAttemptAt), asc(clearances.organizationId))
        .limit(limit);
      return rows;
    });
  }

  /** Inserts the row of the recovery, or changes the given columns of it. */
  private upsert(changes: {
    readonly cursor?: string | null;
    readonly scanStartedAt?: Date;
    readonly scanCursor?: null;
  }): Promise<void> {
    return this.runner.run(async ({ db }): Promise<void> => {
      await db
        .insert(recoveries)
        .values({ id: RECOVERY_ID, ...changes })
        .onConflictDoUpdate({ target: recoveries.id, set: { ...changes, updatedAt: sql`now()` } });
    });
  }
  // #endregion
}
