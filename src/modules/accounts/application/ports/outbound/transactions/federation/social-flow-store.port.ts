import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { FederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/federated-identity.value-object.js';
import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { LinkedFederatedAccount } from '../../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import type { SocialSignUpProvisionInput } from '../../../../models/federated-sign-in/social-sign-up-provision.model.js';

/** Repositories bound to one global Identity transaction. */
export interface SocialFlowStore {
  // #region Methods
  /** Allocates a flow identifier from the database in this transaction. */
  nextFlowId(): Promise<string>;

  /** Inserts an open flow under its unique state digest. */
  insert(flow: FederatedSignInFlow, signupLanguage?: string): Promise<void>;

  /** Locks the flow selected by its state digest until this transaction finishes. */
  findByStateHash(hash: string): Promise<{
    readonly flow: FederatedSignInFlow;
    readonly version: number;
    readonly signupLanguage?: string;
  } | null>;

  /** Provisions a fresh account and link in the same transaction as the flow. */
  provisionSignUp(input: SocialSignUpProvisionInput): Promise<LinkedFederatedAccount | null>;

  /**
   * Advances the locked phase only when its prior version still matches, writing beside the state
   * the display label a verified social sign-in callback captured and the application (OAuth client
   * id) that verified the identity of a link callback, when given.
   */
  save(
    flow: FederatedSignInFlow,
    version: number,
    accountLabel?: string | null,
    clientId?: string,
  ): Promise<boolean>;

  /** Locks the exact existing social identity without email-based account matching. */
  findLink(identity: FederatedIdentity): Promise<LinkedFederatedAccount | null>;

  /**
   * Reads the exact existing identity without locking it, to learn the account to lock first: a
   * callback locks the account (`isEligible`), then the link (`findLink`), and checks that the link
   * is still the one it read, the order a link removal and a federated finish follow.
   */
  readLink(identity: FederatedIdentity): Promise<LinkedFederatedAccount | null>;

  /** Locks and checks the account and current authority policy without bypassing MFA. */
  isEligible(
    userId: string,
    connection: FederatedConnection,
    expectedMemberId?: string,
  ): Promise<boolean>;
  // #endregion
}
