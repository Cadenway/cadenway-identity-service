import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';

import type { DesktopApprovalFlowStore } from '../../../../../application/ports/outbound/transactions/federation/desktop-approval-flow-store.port.js';
import type { DesktopApprovalFlowUnitOfWork } from '../../../../../application/ports/outbound/transactions/federation/desktop-approval-flow-unit-of-work.port.js';
import { DrizzleDesktopHandoffSsoFlowRepository } from '../../repositories/desktop-handoff/drizzle-desktop-handoff-sso-flow.repository.js';

/**
 * Runs the claim and the completion of a company SSO flow of a desktop approval by the SAML
 * callback in one system transaction over `desktop_handoff_sso_flows`.
 */
export class SystemDesktopApprovalFlowUnitOfWork implements DesktopApprovalFlowUnitOfWork {
  // #region Constructor
  /** Takes the runner of the kit. */
  public constructor(private readonly runner: SystemTransactionRunner) {}
  // #endregion

  // #region Methods
  /** Runs the work in one system transaction. */
  public run<TResult>(
    work: (store: DesktopApprovalFlowStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.runner.run((scope: TransactionScope): Promise<TResult> => {
      const flows = new DrizzleDesktopHandoffSsoFlowRepository(scope.db);
      return work({
        findByStateHash: (hash) => flows.findByStateHash(hash),
        save: (flow, version) => flows.save(flow, version),
      });
    });
  }
  // #endregion
}
