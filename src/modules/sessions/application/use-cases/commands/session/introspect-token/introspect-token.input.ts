/**
 * Interface IntrospectTokenInput
 *
 * @description
 * The value of a session cookie (`IntrospectionRequest` of the contract).
 */
export interface IntrospectTokenInput {
  // #region Properties
  /**
   * Property token
   *
   * @description
   * The token; a secret, never logged.
   *
   * @type {string}
   * @readonly
   */
  readonly token: string;

  /**
   * Property recordActivity
   *
   * @description
   * `true` when the gateway marks the request as a member activity request; absent or `false`,
   * nothing is recorded for the membership.
   *
   * @type {boolean | undefined}
   * @readonly
   */
  readonly recordActivity?: boolean;
  // #endregion
}
