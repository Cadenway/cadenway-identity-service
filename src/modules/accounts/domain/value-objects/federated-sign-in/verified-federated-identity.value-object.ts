import type { FederatedConnection } from './federated-connection.value-object.js';

/** A proof from the provider adapter after verification against the flow's original connection. */
export interface VerifiedFederatedIdentity {
  // #region Properties
  /** The exact authority against which the adapter verified the proof. */
  readonly connection: FederatedConnection;
  readonly subject: string;

  /**
   * How the provider account is shown (`LinkedSignInProvider.accountLabel`): the `email` claim for
   * Google and Microsoft, `@` and the `login` for GitHub, `@` and `preferred_username` for GitLab;
   * `null` when the provider gave none. Display only, never an identifier.
   */
  readonly accountLabel?: string | null;

  /** The verified primary email and account name collected for an explicit new GitHub sign-up. */
  readonly registration?: { readonly email: string; readonly name: string };
  // #endregion
}
