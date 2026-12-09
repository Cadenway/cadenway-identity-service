import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { VerifiedFederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/verified-federated-identity.value-object.js';

type SamlConnection = Extract<FederatedConnection, { readonly provider: 'saml' }>;

/** One server-configured SAML authority and its request and assertion operations. */
export interface SamlSignInConnection {
  // #region Properties
  /** The configured organization, connection and issuer. */
  readonly connection: SamlConnection;
  // #endregion

  // #region Methods
  /**
   * Builds the HTTPS destination for the browser carrying the original request ID and RelayState,
   * with the `IssueInstant` the built `AuthnRequest` states, so that a caller can persist that very
   * instant. With `forceAuthn`, the `AuthnRequest` carries `ForceAuthn="true"` so the identity
   * provider authenticates the person again instead of reusing its session; it is never passive.
   */
  authorizationUrl(
    requestId: string,
    relayState: string,
    options?: { readonly forceAuthn?: boolean },
  ): Promise<{ readonly url: URL; readonly issuedAt: Date }>;

  /**
   * Verifies the response only for the request selected by the durably claimed flow. With
   * `notAuthenticatedBefore`, the assertion must also state an authentication no earlier than that
   * instant, within the clock skew the sign-in allows.
   */
  verify(input: {
    readonly requestId: string;
    readonly requestIssuedAt: Date;
    readonly samlResponse: string;
    readonly notAuthenticatedBefore?: Date;
  }): Promise<
    | { readonly kind: 'verified'; readonly proof: VerifiedFederatedIdentity }
    | { readonly kind: 'refused' | 'unavailable' }
  >;
  // #endregion
}
