import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Table `organization_deletion_recoveries`: where the recovery of missed deletions stands in the
 * export of organization-service (migration 0014), one row per export (`deleted-organizations`).
 * `cursor` is the opaque cursor the next read starts from, `null` for the first page. No
 * `organization_id` and no policy: it belongs to no organization, and only the system transaction
 * of the recovery reads and writes it, by its key.
 */
export default pgTable(
  'organization_deletion_recoveries',
  {
    id: text('id').primaryKey(),
    cursor: text('cursor'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('organization_deletion_recoveries_id_check', sql`${table.id} = 'deleted-organizations'`),
    check(
      'organization_deletion_recoveries_cursor_check',
      sql`${table.cursor} is null or char_length(${table.cursor}) between 1 and 1024`,
    ),
  ],
);
