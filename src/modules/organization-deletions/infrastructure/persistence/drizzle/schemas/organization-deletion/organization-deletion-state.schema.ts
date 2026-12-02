import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `organization_deletion_states`: the deletion of each organization as this service follows
 * it (migration 0014), one row per organization that had a deletion transition. `status` and
 * `deletion_sequence` are the last transition applied by `deletionSequence`; `deleted_at` is the
 * tombstone of an organization deleted for good, never removed, and `erased_at` the end of the
 * erasure of its data. A tenant table: `organization_id`, its key, carries the policy of the kit,
 * forced by hand in the migration. The recovery finds the unfinished erasures across organizations
 * in a system transaction through the partial index on `deleted_at`.
 */
export default pgTable(
  'organization_deletion_states',
  {
    organizationId: uuid('organization_id').primaryKey(),
    status: text('status').$type<'none' | 'scheduled' | 'cancelled' | 'deleted'>().notNull(),
    deletionSequence: integer('deletion_sequence').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    erasedAt: timestamp('erased_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('organization_deletion_states_unerased_index')
      .on(table.deletedAt, table.organizationId)
      .where(sql`${table.deletedAt} is not null and ${table.erasedAt} is null`),
    check(
      'organization_deletion_states_status_check',
      sql`${table.status} in ('none', 'scheduled', 'cancelled', 'deleted')`,
    ),
    check('organization_deletion_states_sequence_check', sql`${table.deletionSequence} >= 0`),
    check(
      'organization_deletion_states_tombstone_check',
      sql`(${table.status} = 'deleted') = (${table.deletedAt} is not null) and (${table.erasedAt} is null or ${table.deletedAt} is not null)`,
    ),
    organizationPolicy('organization_deletion_states_organization_isolation'),
  ],
);
