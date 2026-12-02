/** The start of the link of a social provider to the account of the actor. */
export interface StartSignInProviderLinkInput {
  // #region Properties
  /** The actor, from the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path. */
  readonly userId: string;

  /** The session of the public request, whose recent authentication is checked and which owns the flow. */
  readonly sessionId: string;

  /** The provider to link. */
  readonly provider: 'google' | 'github' | 'microsoft' | 'gitlab';
  // #endregion
}
