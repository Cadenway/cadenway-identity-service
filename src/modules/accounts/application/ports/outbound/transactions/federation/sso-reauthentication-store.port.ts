import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { ApprovalFlowTerms } from '../../../../models/desktop-handoff/approval-flow-terms.model.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';

/**
 * The account transaction of a re-authentication through the company SSO, extended with the
 * federated flows, the SAML links and the local copy of the memberships of the same system
 * transaction. Every query names its account, session or receipt digest. A store serves the flows
 * of one purpose: the re-authentication flows, or the flows that approve a desktop sign-in handoff,
 * which are stored apart and carry the terms of their approval.
 */
export interface SsoReauthenticationStore extends AccountsStore {
  // #region Methods
  /** Allocates a flow identifier from the database in this transaction. */
  nextFlowId(): Promise<string>;

  /**
   * Deletes every re-authentication flow of the session, whatever its phase, so that a new start
   * replaces the previous one: its RelayState and receipt stop working.
   */
  deleteSessionFlows(sessionId: string): Promise<void>;

  /**
   * Inserts an open flow under its unique state digest, with the `attemptSequence` of its start, or
   * `null` for a start without one, and, for a desktop approval flow (and only for one), the terms
   * of its approval.
   */
  insertFlow(
    flow: FederatedSignInFlow,
    attemptSequence: number | null,
    approval?: ApprovalFlowTerms,
  ): Promise<void>;

  /**
   * The highest `attemptSequence` among the re-authentication flows of the session still kept at
   * `nowMs` (the end of their flow or receipt not yet reached), or `null` when none holds one.
   * Locks those flows, expired or not, before their expiry is compared, so a callback that extends
   * one commits first.
   */
  newestAttemptSequence(sessionId: string, nowMs: number): Promise<number | null>;

  /**
   * Locks the re-authentication flow selected by its receipt digest; a sign-in or link receipt is
   * not found, and is never locked, here.
   */
  findFlowByReceiptHash(hash: string): Promise<{
    readonly flow: FederatedSignInFlow;
    readonly version: number;
    readonly approval?: ApprovalFlowTerms;
  } | null>;

  /** Advances the locked flow only when its prior version still matches. */
  saveFlow(flow: FederatedSignInFlow, version: number): Promise<boolean>;

  /**
   * Method lockFlow
   *
   * @description
   * Locks a flow of the purpose of the store, after the locks of the account and the session, as a
   * start takes the flows of the session it deletes.
   *
   * @param {string} flowId - The flow.
   * @returns {Promise<boolean>} Whether the flow is still kept.
   */
  lockFlow(flowId: string): Promise<boolean>;

  /**
   * Locks the SAML link of the account by its id within this connection, or `null` when it is not
   * an active link of that connection.
   */
  lockSamlLink(
    userId: string,
    linkId: string,
    connection: SamlLinkRecord['connection'],
  ): Promise<SamlLinkRecord | null>;

  /**
   * Locks the local copy of the account's active membership of an organization and returns its id,
   * which must match the membership organization-service confirmed.
   */
  activeMembershipId(userId: string, organizationId: string): Promise<string | null>;

  /** Whether the SAML connection is still configured, with the same issuer. */
  isConnectionConfigured(connection: SamlLinkRecord['connection']): boolean;
  // #endregion
}
