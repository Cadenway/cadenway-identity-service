import type { FederatedConnection } from '../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';

/** An active SAML link of an account, a sign-in method while its connection and membership hold. */
export interface SamlLinkRecord {
  // #region Properties
  /** The link. */
  readonly id: string;

  /** The organization connection the link signs in through. */
  readonly connection: Extract<FederatedConnection, { readonly provider: 'saml' }>;
  // #endregion
}
