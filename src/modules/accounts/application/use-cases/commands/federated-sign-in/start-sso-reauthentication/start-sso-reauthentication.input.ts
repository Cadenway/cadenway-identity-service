/** The session of a public request and its actor, as the introspection returned them. */
export interface StartSsoReauthenticationInput {
  // #region Properties
  /** The authenticated account. */
  readonly actorUserId: string;

  /** The session whose window the finish will open. */
  readonly sessionId: string;
  // #endregion
}
