import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { eq, sql } from 'drizzle-orm';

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
    const { organizationId, status, deletionSequence, deletedAt, erasedAt } = deletion.snapshot;
    await this.db
      .update(states)
      .set({ status, deletionSequence, deletedAt, erasedAt, updatedAt: sql`now()` })
      .where(eq(states.organizationId, organizationId));
  }

  /** Inserts the clearance of a deletion unless it exists. */
  public async recordClearance(organizationId: string, deletionId: string): Promise<boolean> {
    const inserted = await this.db
      .insert(clearances)
      .values({ organizationId, deletionId })
      .onConflictDoNothing()
      .returning({ deletionId: clearances.deletionId });
    return inserted.length === 1;
  }
  // #endregion
}
