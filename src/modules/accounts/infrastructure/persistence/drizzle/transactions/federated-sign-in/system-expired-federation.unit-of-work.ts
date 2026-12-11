import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { asc, inArray, lte, sql } from 'drizzle-orm';

import type { ExpiredFederationUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/expired-federation-unit-of-work.port.js';
import type { PurgeExpiredFederationOutput } from '../../../../../application/use-cases/commands/federated-sign-in/purge-expired-federation/purge-expired-federation.output.js';
import desktopApprovalFlows from '../../schemas/desktop-handoff/desktop-handoff-sso-flow.schema.js';
import { federatedSignInFlows } from '../../schemas/federated-sign-in/federated-sign-in-flow.schema.js';
import { samlAssertionReplays } from '../../schemas/federated-sign-in/saml-assertion-replay.schema.js';

/** Uses the system runner for indexed federation maintenance across all organizations. */
export class SystemExpiredFederationUnitOfWork implements ExpiredFederationUnitOfWork {
  // #region Constructor
  /** Binds the system transaction runner owned by Identity. */
  public constructor(private readonly runner: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /**
   * Deletes only the indexed rows past their deadline, leaving concurrent callbacks alone; the
   * company SSO flows of the desktop approvals count among the flows and share their limit, taking
   * what the federated flows left of it.
   */
  public deleteBatch(limit: number): Promise<PurgeExpiredFederationOutput> {
    return this.runner.run(async ({ db }) => {
      const now = sql`transaction_timestamp()`;
      const flows = federatedSignInFlows;
      const assertions = samlAssertionReplays;
      const expiredFlows = db
        .$with('expired_flows')
        .as(
          db
            .select({ id: flows.id })
            .from(flows)
            .where(lte(flows.expiresAt, now))
            .orderBy(asc(flows.expiresAt), asc(flows.id))
            .limit(limit)
            .for('update', { skipLocked: true }),
        );
      const expiredAssertions = db
        .$with('expired_assertions')
        .as(
          db
            .select({ id: assertions.id })
            .from(assertions)
            .where(lte(assertions.expiresAt, now))
            .orderBy(asc(assertions.expiresAt), asc(assertions.id))
            .limit(limit)
            .for('update', { skipLocked: true }),
        );
      const deletedFlows = await db
        .with(expiredFlows)
        .delete(flows)
        .where(inArray(flows.id, db.select({ id: expiredFlows.id }).from(expiredFlows)));
      // The desktop approval flows share the budget of the flows: what the federated flows left.
      const approvalBudget = limit - (deletedFlows.rowCount ?? 0);
      const expiredApprovalFlows = db
        .$with('expired_approval_flows')
        .as(
          db
            .select({ id: desktopApprovalFlows.id })
            .from(desktopApprovalFlows)
            .where(lte(desktopApprovalFlows.expiresAt, now))
            .orderBy(asc(desktopApprovalFlows.expiresAt), asc(desktopApprovalFlows.id))
            .limit(approvalBudget)
            .for('update', { skipLocked: true }),
        );
      const deletedApprovalFlows =
        approvalBudget <= 0
          ? { rowCount: 0 }
          : await db
              .with(expiredApprovalFlows)
              .delete(desktopApprovalFlows)
              .where(
                inArray(
                  desktopApprovalFlows.id,
                  db.select({ id: expiredApprovalFlows.id }).from(expiredApprovalFlows),
                ),
              );
      // The replay guard stores a deadline that already includes its safety margin.
      const deletedAssertions = await db
        .with(expiredAssertions)
        .delete(assertions)
        .where(
          inArray(assertions.id, db.select({ id: expiredAssertions.id }).from(expiredAssertions)),
        );
      return {
        flows: (deletedFlows.rowCount ?? 0) + (deletedApprovalFlows.rowCount ?? 0),
        assertions: deletedAssertions.rowCount ?? 0,
      };
    });
  }
  // #endregion
}
