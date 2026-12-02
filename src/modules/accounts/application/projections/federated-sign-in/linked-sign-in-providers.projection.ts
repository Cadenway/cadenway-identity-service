import type { LinkedSignInProviderView } from './linked-sign-in-provider.projection.js';

/** The card "Fournisseurs de connexion" of an account (`LinkedSignInProviders`). */
export interface LinkedSignInProvidersView {
  // #region Properties
  /** The active social links, at most one per provider, in the order Google, GitHub, Microsoft, GitLab. */
  readonly items: readonly LinkedSignInProviderView[];

  /** Whether the account has a password, the method the card keeps besides the links. */
  readonly hasPassword: boolean;
  // #endregion
}
