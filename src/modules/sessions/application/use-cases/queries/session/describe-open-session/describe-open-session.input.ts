/**
 * Interface DescribeOpenSessionInput
 *
 * @description
 * The session of a person whose organization and SAML source are read.
 */
export interface DescribeOpenSessionInput {
  // #region Properties
  /**
   * Property userId
   *
   * @description
   * The person, who must own the session.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;

  /**
   * Property sessionId
   *
   * @description
   * The session.
   *
   * @type {string}
   * @readonly
   */
  readonly sessionId: string;

  /**
   * Property lock
   *
   * @description
   * Whether to lock the session row until the end of the transaction of the caller, as its
   * revocation locks it.
   *
   * @type {boolean | undefined}
   * @readonly
   */
  readonly lock?: boolean;
  // #endregion
}
