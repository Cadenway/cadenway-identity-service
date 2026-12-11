/**
 * Interface LockRevocationGenerationOutput
 *
 * @description
 * The session revocation generation of the account, locked until the end of the transaction.
 */
export interface LockRevocationGenerationOutput {
  // #region Properties
  /**
   * Property generation
   *
   * @description
   * The generation, `0` for an account that never had one.
   *
   * @type {number}
   * @readonly
   */
  readonly generation: number;
  // #endregion
}
