import { SIGN_IN_PROVIDER_ORDER } from '../../../../../domain/policies/federated-sign-in/sign-in-method.policy.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { ListEnabledSignInProvidersOutput } from './list-enabled-sign-in-providers.output.js';

/**
 * Lists the social providers whose client `SOCIAL_SIGN_IN_CONFIG` configures
 * (`listEnabledSignInProvidersInternal`), in the order Google, GitHub, Microsoft, GitLab; none when
 * the variable is unset. Reads the configuration only.
 */
export class ListEnabledSignInProviders {
  // #region Constructor
  /** Binds the configured social authorities. */
  public constructor(private readonly providers: SocialProviderCatalog) {}
  // #endregion

  // #region Methods
  /** Returns the configured providers. */
  public execute(): ListEnabledSignInProvidersOutput {
    return SIGN_IN_PROVIDER_ORDER.filter(
      (provider) => this.providers.find(provider)?.connection.provider === provider,
    );
  }
  // #endregion
}
