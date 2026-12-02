import type { FederatedIdentity } from './federated-identity.value-object.js';

/** A durable local account link selected by the subject and its verified identity authority. */
export interface LinkedFederatedAccount {
  // #region Properties
  /** Immutable link identity that changes when a link is replaced. */
  readonly id: string;
  readonly userId: string;
  readonly identity: FederatedIdentity;
  readonly status: 'active' | 'revoked';

  /**
   * The application (OAuth client id) a social link was made through, `null` when it was made
   * before it was recorded; absent for a SAML link. Microsoft issues a subject per application
   * (decision of the review of Cadenway/cadenway-identity-service#53).
   */
  readonly clientId?: string | null;
  // #endregion
}
