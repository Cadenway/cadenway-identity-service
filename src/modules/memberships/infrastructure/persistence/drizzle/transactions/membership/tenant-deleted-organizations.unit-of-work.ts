import type { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { and, eq, inArray } from 'drizzle-orm';

import type { DeletedOrganizationsUnitOfWork } from '../../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import memberships from '../../schemas/membership/membership.schema.js';
import tombstones from '../../schemas/membership/organization-tombstone.schema.js';

/** The key of the advisory lock that serializes the copy of an organization with its tombstone. */
function lockKey(organizationId: string): string {
  return `identity-service:organization-tombstone:${organizationId}`;
}

/**
 * `DeletedOrganizationsUnitOfWork` on the tenant runner of the kit: each call joins the tenant
 * transaction of the organization context (the one the deduplicator of a member event opened, or
 * the one of the handler of `organization.deleted.v1`), and the forced policies limit it to that
 * organization, which every statement also names. The memberships are deleted through the index
 * on `(organization_id, user_id)`.
 *
 * The tombstone of an organization may not exist yet, so a row lock cannot serialize it with the
 * member events. Both sides take a transaction-scoped advisory lock of the organization instead:
 * `isDeleted` a shared one, held by the member event until it commits, and `record` an exclusive
 * one. A member event that read no tombstone therefore commits before the tombstone can, and the
 * erasure enqueued with the tombstone deletes what it wrote; one that starts after waits for the
 * tombstone to commit and then reads it.
 */
export class TenantDeletedOrganizationsUnitOfWork implements DeletedOrganizationsUnitOfWork {
  // #region Constructor
  /** Binds the tenant runner of the kit. */
  public constructor(private readonly runner: TenantTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Takes the shared lock of the organization, then reads the tombstone by its key. */
  public isDeleted(organizationId: string): Promise<boolean> {
    return this.runner.run(async ({ db, client }): Promise<boolean> => {
      await client.query('select pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [
        lockKey(organizationId),
      ]);
      const rows = await db
        .select({ organizationId: tombstones.organizationId })
        .from(tombstones)
        .where(eq(tombstones.organizationId, organizationId))
        .limit(1);
      return rows.length > 0;
    });
  }

  /** Takes the exclusive lock of the organization, then inserts the tombstone unless it exists. */
  public record(organizationId: string, deletedAt: Date): Promise<void> {
    return this.runner.run(async ({ db, client }): Promise<void> => {
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
        lockKey(organizationId),
      ]);
      await db.insert(tombstones).values({ organizationId, deletedAt }).onConflictDoNothing();
    });
  }

  /** Deletes a bounded batch of the memberships of the organization. */
  public eraseMemberships(organizationId: string, limit: number): Promise<number> {
    return this.runner.run(async ({ db }): Promise<number> => {
      const batch = db
        .select({ id: memberships.id })
        .from(memberships)
        .where(eq(memberships.organizationId, organizationId))
        .limit(limit);
      const result = await db
        .delete(memberships)
        .where(and(eq(memberships.organizationId, organizationId), inArray(memberships.id, batch)));
      return result.rowCount ?? 0;
    });
  }
  // #endregion
}
