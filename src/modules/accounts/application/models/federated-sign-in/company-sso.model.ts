import type { SamlLinkRecord } from './saml-link-record.model.js';

/**
 * The standing of an account of the company SSO only ("Re-authentication through the company SSO",
 * `openapi/internal/identity-service.yaml`): no active link whose OAuth provider is configured and
 * at least one active SAML link whose connection is configured and whose originating membership is
 * active in the local copy of the memberships. The password is checked by the caller.
 */
export interface CompanySso {
  // #region Properties
  /**
   * Whether the deployment setting `IDENTITY_SSO_REAUTHENTICATION_ENABLED` enables the `sso`
   * methods. Off, such an account keeps the email code methods.
   */
  readonly enabled: boolean;

  /** The qualifying SAML links, the most recently used first; never empty. */
  readonly links: readonly SamlLinkRecord[];
  // #endregion
}
