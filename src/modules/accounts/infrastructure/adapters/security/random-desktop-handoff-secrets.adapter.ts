import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { IssuedHandoffCode } from '../../../application/models/desktop-handoff/issued-handoff-code.model.js';
import type { DesktopHandoffSecrets } from '../../../application/ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';

/**
 * Constant CODE_BYTES
 *
 * @description
 * The randomness of a handoff code: 256 bits, 43 base64url characters.
 *
 * @type {number}
 */
const CODE_BYTES: number = 32;

/**
 * Class RandomDesktopHandoffSecrets
 *
 * @description
 * `DesktopHandoffSecrets` on `node:crypto`: codes from the system random source, SHA-256 hashes in
 * hexadecimal, and the `S256` method of RFC 7636.
 */
export class RandomDesktopHandoffSecrets implements DesktopHandoffSecrets {
  // #region Methods
  /**
   * Method issue
   *
   * @description
   * Draws 32 random bytes and encodes them in base64url without padding.
   *
   * @returns {IssuedHandoffCode} The code and its hash.
   */
  public issue(): IssuedHandoffCode {
    const code: string = randomBytes(CODE_BYTES).toString('base64url');
    return { code, codeHash: this.hashOf(code) };
  }

  /**
   * Method hashOf
   *
   * @description
   * The SHA-256 of the code, hexadecimal.
   *
   * @param {string} code - The code.
   * @returns {string} The hash.
   */
  public hashOf(code: string): string {
    return createHash('sha256').update(code, 'utf8').digest('hex');
  }

  /**
   * Method verifies
   *
   * @description
   * Compares `BASE64URL(SHA256(verifier))` with the challenge in constant time.
   *
   * @param {string} verifier - The verifier.
   * @param {string} challenge - The challenge.
   * @returns {boolean} Whether they match.
   */
  public verifies(verifier: string, challenge: string): boolean {
    const computed: Buffer = Buffer.from(
      createHash('sha256').update(verifier, 'ascii').digest('base64url'),
      'utf8',
    );
    const expected: Buffer = Buffer.from(challenge, 'utf8');
    return computed.length === expected.length && timingSafeEqual(computed, expected);
  }
  // #endregion
}
