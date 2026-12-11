/**
 * Interface DesktopHandoffCode
 *
 * @description
 * A desktop sign-in handoff code as stored (`desktop_handoff_codes`): only its SHA-256, with the
 * account, the issuing session, the `S256` challenge, the generation and the epoch of its issue
 * and its expiry, 120 seconds after the issue.
 */
export interface DesktopHandoffCode {
  // #region Properties
  /** The SHA-256 of the code, hexadecimal; never the code. */
  readonly codeHash: string;

  /** The account. */
  readonly userId: string;

  /** The session that issued the code. */
  readonly sessionId: string;

  /** The challenge the verifier of the redemption must match. */
  readonly codeChallenge: string;

  /** The session revocation generation of the account at the issue. */
  readonly revocationGeneration: number;

  /** The handoff epoch of the issue. */
  readonly epoch: number;

  /** When the code stops working. */
  readonly expiresAt: Date;
  // #endregion
}
