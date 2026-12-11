import type { IssuedHandoffCode } from '../../../../models/desktop-handoff/issued-handoff-code.model.js';

/**
 * Interface DesktopHandoffSecrets
 *
 * @description
 * The secrets of the desktop sign-in handoff: the codes, kept only as their SHA-256, and the
 * `S256` check of a verifier against a challenge (RFC 7636).
 */
export interface DesktopHandoffSecrets {
  // #region Methods
  /**
   * Method issue
   *
   * @description
   * Draws a new code of 256 random bits.
   *
   * @returns {IssuedHandoffCode} The code and its hash.
   */
  issue(): IssuedHandoffCode;

  /**
   * Method hashOf
   *
   * @description
   * The SHA-256 of a code as sent.
   *
   * @param {string} code - The code.
   * @returns {string} Its hash, hexadecimal.
   */
  hashOf(code: string): string;

  /**
   * Method verifies
   *
   * @description
   * Whether the base64url SHA-256 of the verifier is the challenge, compared in constant time.
   *
   * @param {string} verifier - The verifier of the desktop application.
   * @param {string} challenge - The challenge of the code.
   * @returns {boolean} Whether they match.
   */
  verifies(verifier: string, challenge: string): boolean;
  // #endregion
}
