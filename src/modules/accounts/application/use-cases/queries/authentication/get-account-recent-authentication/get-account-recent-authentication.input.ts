/** The session and verified actor named by the gateway. */
export interface GetAccountRecentAuthenticationInput {
  // #region Properties
  /** The user of the verified token. */
  readonly userId: string;

  /** The session identified by introspection. */
  readonly sessionId: string;
  // #endregion
}
