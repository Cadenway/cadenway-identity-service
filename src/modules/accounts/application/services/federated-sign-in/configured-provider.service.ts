import type { FederatedConnection } from '../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { SocialProviderCatalog } from '../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';

/**
 * Whether a social link can sign in now (`LinkedSignInProvider.enabled`): its provider is
 * configured by `SOCIAL_SIGN_IN_CONFIG` with the same issuer and, for Microsoft, the same
 * application. Microsoft issues a different `sub` to each application of a tenant, so a link made
 * through a replaced application registration is never found by a sign-in; a Microsoft link that
 * records no application (made before it was recorded) cannot be shown to match either. Such a
 * link, or one whose provider is no longer configured or whose tenant changed, signs nobody in and
 * never counts as a method. Google, GitHub and GitLab give one subject per account whatever the
 * application, so their application is not compared.
 */
export function isConfiguredSocialLink(
  providers: SocialProviderCatalog,
  link: {
    readonly identity: Exclude<FederatedConnection, { readonly provider: 'saml' }>;
    readonly clientId?: string | null;
  },
): boolean {
  const { identity } = link;
  const configured = providers.find(identity.provider);
  if (
    configured?.connection.provider !== identity.provider ||
    configured.connection.issuer !== identity.issuer
  ) {
    return false;
  }
  return identity.provider !== 'microsoft' || configured.clientId === link.clientId;
}
