import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { VerifiedFederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/verified-federated-identity.value-object.js';

/** A configured social provider for authorization code sign-in. */
export interface SocialSignInProvider {
  // #region Properties
  /** Authority to bind to the flow before issuing a redirect. */
  readonly connection: FederatedConnection & {
    readonly provider: Exclude<FederatedConnection['provider'], 'saml'>;
  };

  /**
   * The registered application (OAuth client id) the provider answers. Microsoft issues a
   * different subject to each application, so a Microsoft link only signs in through the
   * application it was made with.
   */
  readonly clientId: string;
  // #endregion

  // #region Methods
  /** Builds a redirect to the configured provider with per-flow S256 PKCE parameters. */
  authorizationUrl(input: {
    readonly state: string;
    readonly pkceChallenge: string;
    readonly nonce: string;
    readonly signUp?: true;
  }): URL;

  /**
   * Exchanges the code outside a transaction, after the caller has atomically claimed its state
   * and browser binding. The verifier and nonce belong to that claimed flow. Every provider request
   * stops when `signal` aborts, as when the adapter's own timeout ends, with an `unavailable`
   * `SocialSignInProviderError`.
   */
  verify(input: {
    readonly code: string;
    readonly state: string;
    readonly pkceVerifier: string;
    readonly nonce: string;
    readonly signal: AbortSignal;
    readonly signUp?: true;
  }): Promise<VerifiedFederatedIdentity>;
  // #endregion
}
