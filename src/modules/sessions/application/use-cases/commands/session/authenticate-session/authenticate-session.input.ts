/**
 * Interface AuthenticateSessionInput
 *
 * @description
 * The session whose person has just proved who they are.
 */
export interface AuthenticateSessionInput {
  // #region Properties
  /**
   * Property userId
   *
   * @description
   * The person, the actor.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;

  /**
   * Property sessionId
   *
   * @description
   * The session of the request.
   *
   * @type {string}
   * @readonly
   */
  readonly sessionId: string;

  /**
   * Property method
   *
   * @description
   * How the person proved it: `password` for a primary proof (a confirmed or a current password, or
   * the email code of a verified federated account without a password, which the accounts module
   * records as `password` so that it follows the rules of the proof it stands in for), `two-step`
   * for a second factor (a code of the authenticator app, the code that confirms it).
   *
   * @type {'password' | 'two-step'}
   * @readonly
   */
  readonly method: 'password' | 'two-step';
  // #endregion
}
