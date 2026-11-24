/**
 * The verified actor and the account a status message operation names. The message is
 * account-scoped: any organization of the request is ignored, as for the avatar.
 */
export interface StatusMessageOwner {
  // #region Properties
  /** The user of the verified internal token. */
  readonly actorUserId: string;

  /** The account of the route, which must be the actor's own. */
  readonly userId: string;
  // #endregion
}
