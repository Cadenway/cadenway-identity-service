import type { FederatedConnection } from '../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { SocialProviderCatalog } from '../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';

/**
 * Whether a social link can sign in now: its provider is configured by `SOCIAL_SIGN_IN_CONFIG` with
 * the same issuer (`LinkedSignInProvider.enabled`). A link of a provider that is no longer
 * configured, or whose Microsoft tenant changed, signs nobody in and never counts as a method.
 */
export function isConfiguredSocialLink(
  providers: SocialProviderCatalog,
  connection: Exclude<FederatedConnection, { readonly provider: 'saml' }>,
): boolean {
  const configured = providers.find(connection.provider)?.connection;
  return configured?.provider === connection.provider && configured.issuer === connection.issuer;
}
