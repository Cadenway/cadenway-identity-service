import type { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { and, eq, inArray } from 'drizzle-orm';

import type { OrganizationSamlDataUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/organization-saml-data-unit-of-work.port.js';
import { samlAccountLinks } from '../../schemas/federated-sign-in/saml-account-link.schema.js';
import { samlAssertionReplays } from '../../schemas/federated-sign-in/saml-assertion-replay.schema.js';

/**
 * Erases the SAML data of an organization deleted for good in the tenant transaction of the
 * organization context, which the forced policies of both tables limit to that organization; each
 * statement also names it and reads through the unique index the organization leads.
 */
export class TenantOrganizationSamlDataUnitOfWork implements OrganizationSamlDataUnitOfWork {
  // #region Constructor
  /** Binds the tenant runner of the kit. */
  public constructor(private readonly runner: TenantTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Deletes one bounded batch of each table and returns the total deleted. */
  public eraseBatch(organizationId: string, limit: number): Promise<number> {
    return this.runner.run(async ({ db }): Promise<number> => {
      const linkBatch = db
        .select({ id: samlAccountLinks.id })
        .from(samlAccountLinks)
        .where(eq(samlAccountLinks.organizationId, organizationId))
        .limit(limit);
      const links = await db
        .delete(samlAccountLinks)
        .where(
          and(
            eq(samlAccountLinks.organizationId, organizationId),
            inArray(samlAccountLinks.id, linkBatch),
          ),
        );
      const replayBatch = db
        .select({ id: samlAssertionReplays.id })
        .from(samlAssertionReplays)
        .where(eq(samlAssertionReplays.organizationId, organizationId))
        .limit(limit);
      const replays = await db
        .delete(samlAssertionReplays)
        .where(
          and(
            eq(samlAssertionReplays.organizationId, organizationId),
            inArray(samlAssertionReplays.id, replayBatch),
          ),
        );
      return (links.rowCount ?? 0) + (replays.rowCount ?? 0);
    });
  }
  // #endregion
}
