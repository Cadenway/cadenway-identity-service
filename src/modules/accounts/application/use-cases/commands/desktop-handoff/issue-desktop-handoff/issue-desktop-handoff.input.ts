/**
 * Interface IssueDesktopHandoffInput
 *
 * @description
 * A signed-in person issuing a desktop sign-in handoff code from their session
 * (`POST /internal/v1/sessions/{sessionId}/desktop-handoffs`).
 */
export interface IssueDesktopHandoffInput {
  // #region Properties
  /** The person, from the verified internal token. */
  readonly actorUserId: string;

  /** The issuing session. */
  readonly sessionId: string;

  /** The base64url SHA-256 of the verifier of the desktop application. */
  readonly codeChallenge: string;

  /** The approval the issue consumes, `null` when the request named none. */
  readonly approvalId: string | null;
  // #endregion
}
