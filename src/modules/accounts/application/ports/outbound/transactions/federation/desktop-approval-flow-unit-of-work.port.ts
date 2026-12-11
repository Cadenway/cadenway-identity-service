import type { DesktopApprovalFlowStore } from './desktop-approval-flow-store.port.js';

/** Opens one system transaction for the company SSO flows of the desktop approvals. */
export interface DesktopApprovalFlowUnitOfWork {
  // #region Methods
  /** Runs the work in one transaction and commits it. */
  run<TResult>(work: (store: DesktopApprovalFlowStore) => Promise<TResult>): Promise<TResult>;
  // #endregion
}
