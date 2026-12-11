/**
 * Interface IssuedHandoffCode
 *
 * @description
 * A new desktop handoff code: the code, returned once, and the SHA-256 that is stored.
 */
export interface IssuedHandoffCode {
  // #region Properties
  /** The code, 256 random bits in base64url without padding. */
  readonly code: string;

  /** Its SHA-256, hexadecimal. */
  readonly codeHash: string;
  // #endregion
}
