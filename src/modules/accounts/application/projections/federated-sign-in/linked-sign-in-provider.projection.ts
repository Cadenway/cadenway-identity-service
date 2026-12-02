/** One provider account linked to the account (`LinkedSignInProvider`). */
export interface LinkedSignInProviderView {
  // #region Properties
  /** The social provider of the link. */
  readonly provider: 'google' | 'github' | 'microsoft' | 'gitlab';

  /** How the provider account is shown, or `null` when the provider gave none. */
  readonly accountLabel: string | null;

  /** Whether `SOCIAL_SIGN_IN_CONFIG` configures the provider now. */
  readonly enabled: boolean;

  /** When the link was made. */
  readonly linkedAt: Date;

  /** The last federated sign-in through it that opened a session or a challenge. */
  readonly lastUsedAt: Date | null;
  // #endregion
}
