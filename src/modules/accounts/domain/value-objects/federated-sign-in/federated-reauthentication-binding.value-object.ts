/**
 * The account, session and SAML link a re-authentication flow belongs to, fixed at
 * `POST /internal/v1/sessions/{sessionId}/reauthentication/sso` ("Re-authentication through the
 * company SSO", `openapi/internal/identity-service.yaml`). Its callback accepts only an assertion
 * that resolves to this link, and its finish requires the same account and session and rechecks this
 * link and the connection of the flow.
 */
export interface FederatedReauthenticationBinding {
  // #region Properties
  /** The account that started the re-authentication. */
  readonly userId: string;

  /** The session of the public request whose window the finish opens. */
  readonly sessionId: string;

  /** The SAML link whose connection the flow targets; no other link stands in for it. */
  readonly linkId: string;
  // #endregion
}
