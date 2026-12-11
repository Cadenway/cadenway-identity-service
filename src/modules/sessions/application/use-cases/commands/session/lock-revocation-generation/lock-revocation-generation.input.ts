/**
 * Interface LockRevocationGenerationInput
 *
 * @description
 * The account whose session revocation generation is locked.
 */
export interface LockRevocationGenerationInput {
  // #region Properties
  /**
   * Property userId
   *
   * @description
   * The account.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;
  // #endregion
}
