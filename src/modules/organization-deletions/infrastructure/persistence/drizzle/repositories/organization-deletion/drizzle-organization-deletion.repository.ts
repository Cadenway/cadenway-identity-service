import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { ClearanceAttempts } from '../../../../../application/models/organization-deletion/clearance-attempts.model.js';
import type { OrganizationDeletionRepository } from '../../../../../application/ports/outbound/persistence/organization-deletion/organization-deletion-repository.port.js';
import { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import { toOrganizationDeletion } from '../../mappers/organization-deletion/organization-deletion.mapper.js';
import clearances from '../../schemas/organization-deletion/organization-session-clearance.schema.js';
import states from '../../schemas/organization-deletion/organization-deletion-state.schema.js';

/**
 * `OrganizationDeletionRepository` on `organization_deletion_states` and
 * `organization_session_clearances`, in the tenant transaction of its unit of work. Every
 * statement names the organization by its key.
 */
export class DrizzleOrganizationDeletionRepository implements OrganizationDeletionRepository {
  // #region Constructor
  /** Binds the repository to a transaction. */
  public constructor(private readonly db: TransactionDatabase) {}
  // #endregion

  // #region Methods
  /**
   * Inserts the state with no transition when it is missing, then locks the row: two events of
   * one organization handled at once serialize on it.
   */
  public async lock(organizationId: string): Promise<OrganizationDeletion> {
    const start = OrganizationDeletion.start(organizationId).snapshot;
    await this.db
      .insert(states)
      .values({
        organizationId,
        status: start.status,
        deletionSequence: start.deletionSequence,
      })
      .onConflictDoNothing();
    const rows = await this.db
      .select()
      .from(states)
      .where(eq(states.organizationId, organizationId))
      .for('update');
    const row = rows[0];
    if (row === undefined) {
      throw new Error('The deletion state of the organization is missing after its insert.');
    }
    return toOrganizationDeletion(row);
  }

  /** Writes the state of a locked deletion. */
  public async save(deletion: OrganizationDeletion): Promise<void> {
    const {
      organizationId,
      status,
      deletionSequence,
      deletedAt,
      erasedAt,
      erasureAttempts,
      nextErasureAt,
    } = deletion.snapshot;
    await this.db
      .update(states)
      .set({
        status,
        deletionSequence,
        deletedAt,
        erasedAt,
        erasureAttempts,
        nextErasureAt,
        updatedAt: sql`now()`,
      })
      .where(eq(states.organizationId, organizationId));
  }

  /** Inserts the clearance of a deletion unless it exists. */
  public async recordClearance(
    organizationId: string,
    deletionId: string,
    firstCheckAt: Date,
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(clearances)
      .values({ organizationId, deletionId, nextAttemptAt: firstCheckAt })
      .onConflictDoNothing()
      .returning({ deletionId: clearances.deletionId });
    return inserted.length === 1;
  }

  /** Locks the clearance row of a deletion by its key. */
  public async lockClearance(
    organizationId: string,
    deletionId: string,
  ): Promise<'pending' | 'completed' | 'missing'> {
    const rows = await this.db
      .select({ completedAt: clearances.completedAt })
      .from(clearances)
      .where(
        and(eq(clearances.organizationId, organizationId), eq(clearances.deletionId, deletionId)),
      )
      .for('update');
    const row = rows[0];
    if (row === undefined) {
      return 'missing';
    }
    return row.completedAt === null ? 'pending' : 'completed';
  }

  /** Locks the clearance row of a deletion and answers its attempts while it is pending. */
  public async lockPendingClearance(
    organizationId: string,
    deletionId: string,
  ): Promise<ClearanceAttempts | null> {
    const rows = await this.db
      .select({
        completedAt: clearances.completedAt,
        attempts: clearances.attempts,
        nextAttemptAt: clearances.nextAttemptAt,
      })
      .from(clearances)
      .where(
        and(eq(clearances.organizationId, organizationId), eq(clearances.deletionId, deletionId)),
      )
      .for('update');
    const row = rows[0];
    if (row?.completedAt !== null || row.nextAttemptAt === null) {
      return null;
    }
    return { attempts: row.attempts, nextAttemptAt: row.nextAttemptAt };
  }

  /** Writes one more attempt of a pending clearance. */
  public async saveClearanceAttempt(
    organizationId: string,
    deletionId: string,
    attempts: ClearanceAttempts,
  ): Promise<void> {
    await this.db
      .update(clearances)
      .set({ attempts: attempts.attempts, nextAttemptAt: attempts.nextAttemptAt })
      .where(
        and(
          eq(clearances.organizationId, organizationId),
          eq(clearances.deletionId, deletionId),
          isNull(clearances.completedAt),
        ),
      );
  }

  /** Marks the clearance of a deletion completed unless it already is. */
  public async completeClearance(
    organizationId: string,
    deletionId: string,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(clearances)
      .set({ completedAt: now, nextAttemptAt: null })
      .where(
        and(
          eq(clearances.organizationId, organizationId),
          eq(clearances.deletionId, deletionId),
          isNull(clearances.completedAt),
        ),
      );
  }
  // #endregion
}
