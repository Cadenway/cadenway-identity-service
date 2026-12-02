/** The reading of the linked providers of an account. */
export interface ListLinkedSignInProvidersInput {
  // #region Properties
  /** The actor, from the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path. */
  readonly userId: string;
  // #endregion
}
