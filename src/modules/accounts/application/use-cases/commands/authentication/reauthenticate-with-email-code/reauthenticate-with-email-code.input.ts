/** Email confirmation and, when enabled, the authenticator code for an open session. */
export interface ReauthenticateWithEmailCodeInput {
  // #region Properties
  /** The authenticated account. */
  readonly actorUserId: string;

  /** The session that requested the email code. */
  readonly sessionId: string;

  /** The six digits received by email. */
  readonly emailCode: string;

  /** The authenticator code when two-step verification is enabled. */
  readonly code: string | null;
  // #endregion
}
