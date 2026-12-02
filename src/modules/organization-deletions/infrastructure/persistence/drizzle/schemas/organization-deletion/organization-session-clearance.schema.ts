import { organizationPolicy } from '@cadenway/nest-common/database';
import { pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `organization_session_clearances`: the deletions (`deletionId`) whose clearing of the
 * session contexts was enqueued (migration 0014), so that it runs once per deletion whatever the
 * deliveries of its scheduling. `completed_at` marks the end of that clearing: a job of that
 * deletion delivered again afterwards does nothing. A tenant table: `organization_id` leads its key and carries the
 * policy of the kit, forced by hand in the migration.
 */
export default pgTable(
  'organization_session_clearances',
  {
    organizationId: uuid('organization_id').notNull(),
    deletionId: uuid('deletion_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.deletionId] }),
    organizationPolicy('organization_session_clearances_organization_isolation'),
  ],
);
