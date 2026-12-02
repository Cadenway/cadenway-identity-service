import { organizationPolicy } from '@cadenway/nest-common/database';
import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `organization_tombstones`: the organizations deleted for good (`organization.deleted.v1`)
 * whose memberships the copy no longer follows, so that a late member event or transfer of
 * ownership never brings one back (migration 0014). One row per organization, never removed. A
 * tenant table: `organization_id`, its key, carries the policy of the kit, forced by hand in the
 * migration; it is written and read in the tenant transaction of that organization.
 */
export default pgTable(
  'organization_tombstones',
  {
    organizationId: uuid('organization_id').primaryKey(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  () => [organizationPolicy('organization_tombstones_organization_isolation')],
);
