/**
 * Interface GetRecentAuthenticationInput
 *
 * @description
 * The session of a request whose recent authentication the gateway reads before it calls another
 * service for a guarded route (`GET /internal/v1/sessions/{sessionId}/recent-authentication`).
 */
export interface GetRecentAuthenticationInput {
  // #region Properties
  /**
   * Property userId
   *
   * @description
   * The person, the user of the verified internal token.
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
  // #endregion
}
