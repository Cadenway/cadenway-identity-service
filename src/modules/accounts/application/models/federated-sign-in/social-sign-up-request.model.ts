/** A validated request to create a fresh account with GitHub. */
export interface SocialSignUpRequest {
  // #region Properties
  /** Configured provider used for the sign-up. */
  readonly provider: 'github';

  /** The person accepted the terms before beginning the flow. */
  readonly acceptTerms: true;

  /** Whether the session persists across browser restarts. */
  readonly rememberMe: boolean;

  /** Language chosen for the new account. */
  readonly language?: string;
  // #endregion
}
