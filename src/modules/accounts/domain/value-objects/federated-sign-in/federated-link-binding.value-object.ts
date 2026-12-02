/**
 * The account and session a flow of intent `link` belongs to, fixed at
 * `POST /internal/v1/users/{userId}/sign-in-providers/linking` and required again by its finish.
 */
export interface FederatedLinkBinding {
  // #region Properties
  /** The account that started the link. */
  readonly userId: string;

  /** The session of the public request that started the link. */
  readonly sessionId: string;
  // #endregion
}
