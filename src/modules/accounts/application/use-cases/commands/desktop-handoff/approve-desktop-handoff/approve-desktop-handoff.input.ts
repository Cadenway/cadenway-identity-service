/**
 * Interface ApproveDesktopHandoffInput
 *
 * @description
 * A signed-in person approving one desktop sign-in handoff in their session
 * (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals`): the `S256` challenge of the
 * desktop application and the proof the account requires, as for "Recent authentication": a
 * password, an authenticator code, an email code, or an email code with an authenticator code.
 */
export interface ApproveDesktopHandoffInput {
  // #region Properties
  /** The person, from the verified internal token. */
  readonly actorUserId: string;

  /** The session of the request, which the approval belongs to. */
  readonly sessionId: string;

  /** The base64url SHA-256 of the verifier of the desktop application. */
  readonly codeChallenge: string;

  /** The password, `null` with codes; never logged. */
  readonly password: string | null;

  /** The 6 digits of the authenticator app, or `null`. */
  readonly code: string | null;

  /** The 6 digits emailed for this session, or `null`. */
  readonly emailCode: string | null;
  // #endregion
}
