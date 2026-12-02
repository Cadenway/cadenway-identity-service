import { SIGN_IN_PROVIDER_ORDER } from '../../../../../domain/policies/federated-sign-in/sign-in-method.policy.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { SignInProviderUnitOfWork } from '../../../../ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import type { LinkedSignInProvidersView } from '../../../../projections/federated-sign-in/linked-sign-in-providers.projection.js';
import { isConfiguredSocialLink } from '../../../../services/federated-sign-in/configured-provider.service.js';
import type { ListLinkedSignInProvidersInput } from './list-linked-sign-in-providers.input.js';

/**
 * Reads the card "Fournisseurs de connexion" (`listLinkedSignInProvidersInternal`): the active
 * social links of the actor, each `enabled` from the current configuration, and whether the account
 * has a password. Revoked and SAML links are not listed. Another or unknown account answers
 * `user.not-found`.
 */
export class ListLinkedSignInProviders {
  // #region Constructor
  /** Binds the read transaction and the configured social authorities. */
  public constructor(
    private readonly unitOfWork: SignInProviderUnitOfWork,
    private readonly providers: SocialProviderCatalog,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Returns the links in the order Google, GitHub, Microsoft, GitLab.
   *
   * @throws {AccountRefusal} `user.not-found`.
   */
  public async execute(input: ListLinkedSignInProvidersInput): Promise<LinkedSignInProvidersView> {
    if (input.actorUserId !== input.userId) {
      throw new AccountRefusal({ reason: 'user-not-found' });
    }
    return this.unitOfWork.run(
      async (store) => {
        if ((await store.users.findById(input.userId)) === null) {
          throw new AccountRefusal({ reason: 'user-not-found' });
        }
        const links = await store.socialLinks(input.userId);
        const hasPassword = (await store.credentials.findHash(input.userId)) !== null;
        return {
          items: SIGN_IN_PROVIDER_ORDER.flatMap((provider) =>
            links
              .filter((link) => link.identity.provider === provider)
              .slice(0, 1)
              .map((link) => ({
                provider,
                accountLabel: link.accountLabel,
                enabled: isConfiguredSocialLink(this.providers, link.identity),
                linkedAt: link.linkedAt,
                lastUsedAt: link.lastUsedAt,
              })),
          ),
          hasPassword,
        };
      },
      { readOnly: true },
    );
  }
  // #endregion
}
