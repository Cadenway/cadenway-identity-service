/** The session of a public request and its actor, as the introspection returned them. */
export interface StartSsoReauthenticationInput {
  // #region Properties
  /** The authenticated account. */
  readonly actorUserId: string;

  /** The session whose window the finish will open. */
  readonly sessionId: string;

  /**
   * The place of this start among the starts of the browser, or `null` for a start without one,
   * which holds no order. Only its order among the flows of the session counts.
   */
  readonly attemptSequence: number | null;
  // #endregion
}
