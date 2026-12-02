/**
 * Interface CheckSessionAuthenticationInput
 *
 * @description
 * The session of a request of a person whose recent authentication a guarded route checks.
 */
export interface CheckSessionAuthenticationInput {
  // #region Properties
  /**
   * Property userId
   *
   * @description
   * The person, the actor of the request.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;

  /**
   * Property sessionId
   *
   * @description
   * The session of the request, as the introspection returned it.
   *
   * @type {string}
   * @readonly
   */
  readonly sessionId: string;

  /**
   * Property lock
   *
   * @description
   * Locks the session row until the caller's transaction ends, so a revocation that committed first
   * is seen and one that comes later waits: for a write that must not outlive its session.
   *
   * @type {boolean | undefined}
   * @readonly
   */
  readonly lock?: boolean;
  // #endregion
}
