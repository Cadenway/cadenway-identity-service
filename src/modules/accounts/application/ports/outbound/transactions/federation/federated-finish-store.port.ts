import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { FederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/federated-identity.value-object.js';
import type { LinkedFederatedAccount } from '../../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';

/** The locked receipt, account, membership and policy of one sign-in transaction. */
export interface FederatedFinishStore extends AccountsStore {
  // #region Methods
  /**
   * Locks the flow selected by its continuation digest, with the display label its social callback
   * captured (`null`: the provider gave none; `undefined`: none captured, a previous receipt).
   */
  findByReceiptHash(hash: string): Promise<{
    readonly flow: FederatedSignInFlow;
    readonly version: number;
    readonly accountLabel: string | null | undefined;
  } | null>;

  /** Saves the receipt transition in the current transaction. */
  save(flow: FederatedSignInFlow, version: number): Promise<boolean>;

  /** Locks and checks the exact provider identity link. */
  findLink(identity: FederatedIdentity): Promise<LinkedFederatedAccount | null>;

  /** Checks the current policy for this account and connection in the same transaction. */
  isAllowed(userId: string, connection: FederatedConnection): Promise<boolean>;

  /**
   * Whether the locked link can still sign in through the configured authority: always for SAML
   * (its connection is checked by `isAllowed`); for a social link, its provider configured with
   * the same issuer and, for Microsoft, the same application (`isConfiguredSocialLink`), so a
   * receipt or challenge issued under a replaced application opens no session.
   */
  isLinkConfigured(link: LinkedFederatedAccount): boolean;

  /** Checks the current organization membership in the same transaction. */
  activeMembershipId(userId: string, organizationId: string): Promise<string | null>;

  /**
   * Records a sign-in through an active social link that opened a session or a challenge: its
   * `lastUsedAt`, and its display label as the callback captured it (`undefined`: kept).
   */
  recordLinkUse(linkId: string, accountLabel: string | null | undefined, now: Date): Promise<void>;

  /** Records a sign-in through an active SAML link that opened a session or a challenge. */
  recordSamlLinkUse(linkId: string, now: Date): Promise<void>;
  // #endregion
}
