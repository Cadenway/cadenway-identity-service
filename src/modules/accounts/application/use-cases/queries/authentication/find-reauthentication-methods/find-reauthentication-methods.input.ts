/**
 * Interface FindReauthenticationMethodsInput
 *
 * @description
 * The account whose confirmation methods a guarded route of another module needs.
 */
export interface FindReauthenticationMethodsInput {
  // #region Properties
  /**
   * Property userId
   *
   * @description
   * The account, the verified actor of the refused request.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;
  // #endregion
}
