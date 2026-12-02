import type { TenantTransactionRunner } from '@cadenway/nest-common/database';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import type { OrganizationSessionDataUnitOfWork } from '../../../../../application/ports/outbound/transactions/session/organization-session-data-unit-of-work.port.js';
import policies from '../../schemas/authentication-policy/authentication-policy.schema.js';
import choices from '../../schemas/session/organization-choice.schema.js';
import tickets from '../../schemas/session/realtime-ticket.schema.js';
import activityWindows from '../../schemas/session/member-activity-window.schema.js';
import clearances from '../../schemas/session/session-deletion-clearance.schema.js';
import sessions from '../../schemas/session/session.schema.js';

/**
 * Erases the session data of an organization deleted for good in the tenant transaction of the
 * organization context, which the forced policies of the three tables limit to that organization;
 * every statement also names it. The choices are read through their index on `organization_id`,
 * the policy by its key, and the tickets, which live 60 seconds and are purged every minute, by a
 * bounded scan of their small table; the clearances of its sessions through their index on
 * `organization_id`, and the activity windows of its memberships through their key, which
 * `organization_id` leads. The policy is deleted last, and only once no session neither revoked nor
 * expired still names the organization (`EndOrganizationSessions` settled them before): losing it
 * would give such a session the longer inactivity of a session without organization. When one is
 * still there, the batch fails and the erasure job retries, settling the sessions first.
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
      const clearanceBatch = db
        .select({ deletionId: clearances.deletionId, sessionId: clearances.sessionId })
        .from(clearances)
        .where(eq(clearances.organizationId, organizationId))
        .limit(limit);
      const deletedClearances = await db
        .delete(clearances)
        .where(
          and(
            eq(clearances.organizationId, organizationId),
            inArray(sql`(${clearances.deletionId}, ${clearances.sessionId})`, clearanceBatch),
          ),
        );
      const activityBatch = db
        .select({ memberId: activityWindows.memberId })
        .from(activityWindows)
        .where(eq(activityWindows.organizationId, organizationId))
        .limit(limit);
      const deletedActivity = await db
        .delete(activityWindows)
        .where(
          and(
            eq(activityWindows.organizationId, organizationId),
            inArray(activityWindows.memberId, activityBatch),
          ),
        );
      const unended = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(
          and(
            eq(sessions.organizationId, organizationId),
            isNull(sessions.revokedAt),
            gt(sessions.expiresAt, sql`now()`),
          ),
        )
        .limit(1);
      if (unended.length > 0) {
        throw new Error('A session still acts on the deleted organization: the erasure retries.');
      }
      const deletedPolicies = await db
        .delete(policies)
        .where(eq(policies.organizationId, organizationId));
      return (
        (deletedChoices.rowCount ?? 0) +
        (deletedTickets.rowCount ?? 0) +
        (deletedClearances.rowCount ?? 0) +
        (deletedActivity.rowCount ?? 0) +
        (deletedPolicies.rowCount ?? 0)
      );
    });
  }
  // #endregion
}
