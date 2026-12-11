/**
 * Interface AdvanceRevocationGenerationOutput
 *
 * @description
 * The session revocation generation of the account, after it advanced.
 */
export interface AdvanceRevocationGenerationOutput {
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
