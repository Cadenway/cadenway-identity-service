import type { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { and, eq, inArray } from 'drizzle-orm';

import type { DeletedOrganizationsUnitOfWork } from '../../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import memberships from '../../schemas/membership/membership.schema.js';
import tombstones from '../../schemas/membership/organization-tombstone.schema.js';

/**
 * `DeletedOrganizationsUnitOfWork` on the tenant runner of the kit: each call joins the tenant
 * transaction of the organization context (the one the deduplicator of a member event opened, or
 * the one of the handler of `organization.deleted.v1`), and the forced policies limit it to that
 * organization, which every statement also names. The memberships are deleted through the index
 * on `(organization_id, user_id)`.
 */
export class TenantDeletedOrganizationsUnitOfWork implements DeletedOrganizationsUnitOfWork {
  // #region Constructor
  /** Binds the tenant runner of the kit. */
  public constructor(private readonly runner: TenantTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Reads the tombstone by its key. */
  public isDeleted(organizationId: string): Promise<boolean> {
    return this.runner.run(async ({ db }): Promise<boolean> => {
      const rows = await db
        .select({ organizationId: tombstones.organizationId })
        .from(tombstones)
        .where(eq(tombstones.organizationId, organizationId))
        .limit(1);
      return rows.length > 0;
    });
  }

  /** Inserts the tombstone unless it exists. */
  public record(organizationId: string, deletedAt: Date): Promise<void> {
    return this.runner.run(async ({ db }): Promise<void> => {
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
