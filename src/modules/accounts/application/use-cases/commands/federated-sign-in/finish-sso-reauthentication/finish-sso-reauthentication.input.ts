/** The continuation receipt of a re-authentication and, when enrolled, the authenticator code. */
export interface FinishSsoReauthenticationInput {
  // #region Properties
  /** The authenticated account. */
  readonly actorUserId: string;

  /** The session of the public request, which must be the one that started the flow. */
  readonly sessionId: string;

  /** The continuation receipt the gateway received. Never logged. */
  readonly receipt: string;

  /** The authenticator code for `sso-and-authenticator-app`, or `null`. Never logged. */
  readonly code: string | null;
  // #endregion
}
