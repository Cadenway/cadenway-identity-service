import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { and, asc, eq, isNotNull, isNull, lte, sql } from 'drizzle-orm';

import type { DeletionRecoveryUnitOfWork } from '../../../../../application/ports/outbound/transactions/organization-deletion/deletion-recovery-unit-of-work.port.js';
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
  /** Reads the stored cursor. */
  public readCursor(): Promise<string | null> {
    return this.runner.run(async ({ db }): Promise<string | null> => {
      const rows = await db
        .select({ cursor: recoveries.cursor })
        .from(recoveries)
        .where(eq(recoveries.id, RECOVERY_ID))
        .limit(1);
      return rows[0]?.cursor ?? null;
    });
  }

  /** Stores the cursor. */
  public saveCursor(cursor: string | null): Promise<void> {
    return this.runner.run(async ({ db }): Promise<void> => {
      await db
        .insert(recoveries)
        .values({ id: RECOVERY_ID, cursor })
        .onConflictDoUpdate({
          target: recoveries.id,
          set: { cursor, updatedAt: sql`now()` },
        });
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
  // #endregion
}
