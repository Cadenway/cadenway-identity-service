/** The social providers in the order the screens show them ("Fournisseurs de connexion"). */
export const SIGN_IN_PROVIDER_ORDER = ['google', 'github', 'microsoft', 'gitlab'] as const;

/** The sign-in methods an account keeps once a link is removed, as far as they are known. */
interface RemainingSignInMethods {
  // #region Properties
  /** The account has a password credential. */
  readonly password: boolean;

  /** Active social links, other than the one removed, whose provider is configured. */
  readonly enabledSocialLinks: number;

  /** Active SAML links whose connection is configured and whose membership organization-service confirmed. */
  readonly confirmedSamlLinks: number;
  // #endregion
}

/**
 * Whether an account still signs in after the removal of a link
 * (`unlinkSignInProviderInternal`, `409 auth.last-sign-in-method`; mockup Compte › Sécurité:
 * "Gardez au moins une méthode : mot de passe ou fournisseur associé."). A link whose provider is
 * not configured never counts, so its own removal is never refused: the caller skips this rule.
 */
export function keepsSignInMethod(remaining: RemainingSignInMethods): boolean {
  return remaining.password || remaining.enabledSocialLinks > 0 || remaining.confirmedSamlLinks > 0;
}
