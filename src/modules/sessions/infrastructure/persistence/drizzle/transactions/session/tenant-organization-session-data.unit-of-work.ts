import type { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { and, eq, inArray } from 'drizzle-orm';

import type { OrganizationSessionDataUnitOfWork } from '../../../../../application/ports/outbound/transactions/session/organization-session-data-unit-of-work.port.js';
import policies from '../../schemas/authentication-policy/authentication-policy.schema.js';
import choices from '../../schemas/session/organization-choice.schema.js';
import tickets from '../../schemas/session/realtime-ticket.schema.js';

/**
 * Erases the session data of an organization deleted for good in the tenant transaction of the
 * organization context, which the forced policies of the three tables limit to that organization;
 * every statement also names it. The choices are read through their index on `organization_id`,
 * the policy by its key, and the tickets, which live 60 seconds and are purged every minute, by a
 * bounded scan of their small table.
 */
export class TenantOrganizationSessionDataUnitOfWork implements OrganizationSessionDataUnitOfWork {
  // #region Constructor
  /** Binds the tenant runner of the kit. */
  public constructor(private readonly runner: TenantTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Deletes one bounded batch of each table and returns the total deleted. */
  public eraseBatch(organizationId: string, limit: number): Promise<number> {
    return this.runner.run(async ({ db }): Promise<number> => {
      const choiceBatch = db
        .select({ userId: choices.userId })
        .from(choices)
        .where(eq(choices.organizationId, organizationId))
        .limit(limit);
      const deletedChoices = await db
        .delete(choices)
        .where(
          and(eq(choices.organizationId, organizationId), inArray(choices.userId, choiceBatch)),
        );
      const ticketBatch = db
        .select({ tokenHash: tickets.tokenHash })
        .from(tickets)
        .where(eq(tickets.organizationId, organizationId))
        .limit(limit);
      const deletedTickets = await db
        .delete(tickets)
        .where(
          and(eq(tickets.organizationId, organizationId), inArray(tickets.tokenHash, ticketBatch)),
        );
      const deletedPolicies = await db
        .delete(policies)
        .where(eq(policies.organizationId, organizationId));
      return (
        (deletedChoices.rowCount ?? 0) +
        (deletedTickets.rowCount ?? 0) +
        (deletedPolicies.rowCount ?? 0)
      );
    });
  }
  // #endregion
}
