/** The provider and display label a linked or unlinked event shows in its security e-mail. */
export interface SignInProviderChange {
  // #region Properties
  /** The social provider of the link. */
  readonly provider: 'google' | 'github' | 'microsoft' | 'gitlab';

  /** How the provider account was shown when the change was committed, or `null`. */
  readonly accountLabel: string | null;
  // #endregion
}
