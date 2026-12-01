/**
 * Interface RecentAuthenticationWindow
 *
 * @description
 * The window of recent authentication of a session that counts for its account: when its person
 * last proved who they are, and when the guarded routes require it again, 10 minutes later
 * ("Recent authentication" of `openapi/internal/identity-service.yaml`).
 */
export interface RecentAuthenticationWindow {
  // #region Properties
  /**
   * Property authenticatedAt
   *
   * @description
   * When the person proved who they are.
   *
   * @type {Date}
   * @readonly
   */
  readonly authenticatedAt: Date;

  /**
   * Property expiresAt
   *
   * @description
   * When the window ends, `Session.RECENT_AUTHENTICATION_MS` after `authenticatedAt`.
   *
   * @type {Date}
   * @readonly
   */
  readonly expiresAt: Date;
  // #endregion
}
