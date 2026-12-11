/**
 * Interface StartDesktopHandoffSsoApprovalInput
 *
 * @description
 * A signed-in person of the company SSO starting the SAML flow that approves one desktop sign-in
 * handoff in their session (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso`).
 */
export interface StartDesktopHandoffSsoApprovalInput {
  // #region Properties
  /** The person, from the verified internal token. */
  readonly actorUserId: string;

  /** The session of the request, which the approval will belong to. */
  readonly sessionId: string;

  /** The base64url SHA-256 of the verifier of the desktop application. */
  readonly codeChallenge: string;

  /** The `attemptSequence` of the public start, or `null` without one. */
  readonly attemptSequence: number | null;
  // #endregion
}
