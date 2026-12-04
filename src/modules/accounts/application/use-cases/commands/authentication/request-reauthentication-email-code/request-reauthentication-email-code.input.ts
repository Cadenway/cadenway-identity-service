/** The authenticated account and session requesting an email confirmation code. */
export interface RequestReauthenticationEmailCodeInput {
  // #region Properties
  /** The authenticated account. */
  readonly actorUserId: string;

  /** The requesting session. */
  readonly sessionId: string;
  // #endregion
}
