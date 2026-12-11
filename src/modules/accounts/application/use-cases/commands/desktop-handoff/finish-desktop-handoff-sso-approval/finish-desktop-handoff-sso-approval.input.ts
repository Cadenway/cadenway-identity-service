/**
 * Interface FinishDesktopHandoffSsoApprovalInput
 *
 * @description
 * The return of a person of the company SSO from the flow that approves one desktop sign-in
 * handoff (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso/finish`).
 */
export interface FinishDesktopHandoffSsoApprovalInput {
  // #region Properties
  /** The person, from the verified internal token. */
  readonly actorUserId: string;

  /** The session of the request, which the approval belongs to. */
  readonly sessionId: string;

  /** The one-use receipt of the SAML callback; never logged. */
  readonly receipt: string;

  /** The 6 digits of the authenticator app, or `null`. */
  readonly code: string | null;
  // #endregion
}
