import { organizationPolicy } from '@cadenway/nest-common/database';
import { index, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `session_deletion_clearances`: the sessions that left an organization for one scheduled
 * deletion (`deletion_id`), recorded in the system transaction that cleared them with their
 * `session.organization-changed.v1` (migration 0014). A retry of the clearance of that deletion
 * skips them, so a session that chose the organization again since keeps it. `session_id` names a
 * session without a foreign key, so the record survives the session. `organization_id` carries
 * the policy of the kit, forced by hand in the migration, and leads the index the erasure of the
 * organization deletes through.
 */
export default pgTable(
  'session_deletion_clearances',
  {
    deletionId: uuid('deletion_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    organizationId: uuid('organization_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.deletionId, table.sessionId] }),
    index('session_deletion_clearances_organization_id_index').on(table.organizationId),
    organizationPolicy('session_deletion_clearances_organization_isolation'),
  ],
);
