import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `organization_deletion_states`: the deletion of each organization as this service follows
 * it (migration 0014), one row per organization that had a deletion transition. `status` and
 * `deletion_sequence` are the last transition applied by `deletionSequence`; `deleted_at` is the
 * tombstone of an organization deleted for good, never removed, and `erased_at` the end of the
 * erasure of its data; `erasure_attempts` and `next_erasure_at` pace the recovery of an erasure that
 * did not finish. A tenant table: `organization_id`, its key, carries the policy of the kit,
 * forced by hand in the migration. The recovery finds the unfinished erasures across organizations
 * in a system transaction through the partial index on `next_erasure_at`.
 */
export default pgTable(
  'organization_deletion_states',
  {
    organizationId: uuid('organization_id').primaryKey(),
    status: text('status').$type<'none' | 'scheduled' | 'cancelled' | 'deleted'>().notNull(),
    deletionSequence: integer('deletion_sequence').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    erasedAt: timestamp('erased_at', { withTimezone: true }),
    erasureAttempts: integer('erasure_attempts').notNull().default(0),
    nextErasureAt: timestamp('next_erasure_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('organization_deletion_states_erasure_due_index')
      .on(table.nextErasureAt, table.organizationId)
      .where(sql`${table.deletedAt} is not null and ${table.erasedAt} is null`),
    check(
      'organization_deletion_states_status_check',
      sql`${table.status} in ('none', 'scheduled', 'cancelled', 'deleted')`,
    ),
    check('organization_deletion_states_sequence_check', sql`${table.deletionSequence} >= 0`),
    check(
      'organization_deletion_states_erasure_attempts_check',
      sql`${table.erasureAttempts} >= 0`,
    ),
    check(
      'organization_deletion_states_tombstone_check',
      sql`(${table.status} = 'deleted') = (${table.deletedAt} is not null) and (${table.erasedAt} is null or ${table.deletedAt} is not null)`,
    ),
    organizationPolicy('organization_deletion_states_organization_isolation'),
  ],
);
