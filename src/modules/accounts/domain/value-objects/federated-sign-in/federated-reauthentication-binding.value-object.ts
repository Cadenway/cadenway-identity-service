/**
 * The account, session, SAML link and originating member a re-authentication flow belongs to, fixed
 * at `POST /internal/v1/sessions/{sessionId}/reauthentication/sso` ("Re-authentication through the
 * company SSO", `openapi/internal/identity-service.yaml`). Its callback accepts only an assertion
 * that resolves to this link, and its finish requires the same account and session and rechecks this
 * link, the connection of the flow and this very member.
 */
export interface FederatedReauthenticationBinding {
  // #region Properties
  /** The account that started the re-authentication. */
  readonly userId: string;

  /** The session of the public request whose window the finish opens. */
  readonly sessionId: string;

  /** The SAML link whose connection the flow targets; no other link stands in for it. */
  readonly linkId: string;

  /**
   * The member of the link's organization that organization-service confirmed at the start, and
   * that the local copy of the memberships held under the locks. The finish requires both to still
   * name this member: a member removed and added again is another member.
   */
  readonly memberId: string;
  // #endregion
}
