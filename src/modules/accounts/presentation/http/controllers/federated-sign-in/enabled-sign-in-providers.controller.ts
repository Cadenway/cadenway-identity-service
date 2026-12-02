import type { EnabledSignInProviders } from '@cadenway/contracts/types/internal/identity-service';
import { getOrganizationContext, InternalAccess, ProblemException } from '@cadenway/nest-common';
import { Controller, Get } from '@nestjs/common';

import { ListEnabledSignInProviders } from '../../../../application/use-cases/queries/federated-sign-in/list-enabled-sign-in-providers/list-enabled-sign-in-providers.use-case.js';

/**
 * `GET /internal/v1/auth/sign-in-providers` (`listEnabledSignInProvidersInternal`): the social
 * providers `SOCIAL_SIGN_IN_CONFIG` configures, for the sign-in screen and the account page.
 * Issuer `api-gateway`, actor `anonymous`, no organization. Reads the configuration only.
 */
@Controller('internal/v1/auth/sign-in-providers')
@InternalAccess({ issuers: ['api-gateway'], actors: ['anonymous'], organization: 'optional' })
export class EnabledSignInProvidersController {
  // #region Constructor
  /** Binds the configured provider list. */
  public constructor(private readonly listEnabled: ListEnabledSignInProviders) {}
  // #endregion

  // #region Methods
  /** Answers the configured providers in the order Google, GitHub, Microsoft, GitLab. */
  @Get()
  public list(): EnabledSignInProviders {
    const context = getOrganizationContext();
    if (context !== undefined && context.organizationId !== null) {
      throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
    }
    return { providers: this.listEnabled.execute().map((provider) => ({ provider })) };
  }
  // #endregion
}
