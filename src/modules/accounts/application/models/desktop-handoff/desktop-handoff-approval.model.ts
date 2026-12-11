/**
 * Interface DesktopHandoffApproval
 *
 * @description
 * A desktop sign-in handoff approval (`desktop_handoff_approvals`): a session's confirmation, by a
 * proof, of one `S256` challenge, which one issue of a handoff code consumes ("Desktop sign-in
 * handoff" of the internal contract).
 */
export interface DesktopHandoffApproval {
  // #region Properties
  /** The id the issue names. */
  readonly id: string;

  /** The account. */
  readonly userId: string;

  /** The session that approved, the only one that can issue with it. */
  readonly sessionId: string;

  /** The base64url SHA-256 of the verifier of the desktop application. */
  readonly codeChallenge: string;

  /** The session revocation generation of the account when the approval was stored. */
  readonly revocationGeneration: number;

  /** The handoff epoch of the instance that stored it. */
  readonly epoch: number;

  /** When it ends unused, 5 minutes after the confirmation. */
  readonly expiresAt: Date;
  // #endregion
}
