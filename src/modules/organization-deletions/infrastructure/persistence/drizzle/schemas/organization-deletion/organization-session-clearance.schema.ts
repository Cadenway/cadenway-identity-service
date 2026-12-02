import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `organization_session_clearances`: the deletions (`deletionId`) whose clearing of the
 * session contexts was enqueued (migration 0014), so that it runs once per deletion whatever the
 * deliveries of its scheduling. `completed_at` marks the end of that clearing: a job of that
 * deletion delivered again afterwards does nothing. While it is pending, `attempts` and
 * `next_attempt_at` pace the recovery, which enqueues it again through the partial index on
 * `next_attempt_at`. A tenant table: `organization_id` leads its key and carries the
 * policy of the kit, forced by hand in the migration.
 */
export default pgTable(
  'organization_session_clearances',
  {
    organizationId: uuid('organization_id').notNull(),
    deletionId: uuid('deletion_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.deletionId] }),
    index('organization_session_clearances_due_index')
      .on(table.nextAttemptAt, table.organizationId, table.deletionId)
      .where(sql`${table.completedAt} is null`),
    check('organization_session_clearances_attempts_check', sql`${table.attempts} >= 0`),
    organizationPolicy('organization_session_clearances_organization_isolation'),
  ],
);
