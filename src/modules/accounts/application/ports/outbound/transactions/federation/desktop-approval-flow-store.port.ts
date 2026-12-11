import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';

/**
 * The company SSO flows that approve a desktop sign-in handoff, in one system transaction, as the
 * SAML callback claims and completes them. They are stored apart from the federated sign-in flows.
 */
export interface DesktopApprovalFlowStore {
  // #region Methods
  /** Locks the flow selected by its RelayState digest until this transaction finishes. */
  findByStateHash(hash: string): Promise<{
    readonly flow: FederatedSignInFlow;
    readonly version: number;
  } | null>;

  /** Advances the locked phase only when its prior version still matches. */
  save(flow: FederatedSignInFlow, version: number): Promise<boolean>;
  // #endregion
}
