import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `member_activity_windows`: the last five-minute UTC window of activity recorded for each
 * membership ("Member activity" of `openapi/internal/identity-service.yaml`), the throttle of
 * `user.activity-recorded.v1` (migration 0015). One row per membership, never a history:
 * `last_active_at` is the start of the latest window, and `version` the version of the activity
 * record of the membership, which only its windows move and which its events carry. A marked
 * introspection writes it in its system transaction, by organization and membership, with the
 * event. `member_id` names a membership of organization-service and `user_id` an account, without
 * a foreign key. `organization_id` leads the key and carries the policy of the kit, forced by hand
 * in the migration; the erasure of a deleted organization deletes through the key, the erasure of
 * a deleted account through the index on `user_id`.
 */
export default pgTable(
  'member_activity_windows',
  {
    organizationId: uuid('organization_id').notNull(),
    memberId: uuid('member_id').notNull(),
    userId: uuid('user_id').notNull(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.memberId] }),
    index('member_activity_windows_user_id_index').on(table.userId),
    check('member_activity_windows_version_check', sql`${table.version} >= 1`),
    organizationPolicy('member_activity_windows_organization_isolation'),
  ],
);
