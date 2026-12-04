import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { signUpLanguage } from '../../../../../domain/policies/accounts/sign-up-language.policy.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SocialFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import type { StartSocialSignInInput } from './start-social-sign-in.input.js';
import type { StartSocialSignInOutput } from './start-social-sign-in.output.js';
import type { SocialSignUpRequest } from '../../../../models/federated-sign-in/social-sign-up-request.model.js';

/** Issues a browser-bound social sign-in before returning its provider redirect. */
export class StartSocialSignIn {
  // #region Constructor
  /** Binds the authority catalog, credential source, clock and global transaction. */
  public constructor(
    private readonly providers: SocialProviderCatalog,
    private readonly credentials: SocialFlowCredentials,
    private readonly clock: Clock,
    private readonly work: SocialFlowUnitOfWork,
  ) {}
  // #endregion

  // #region Methods
  /** Commits the browser binding and records the language only for an accepted sign-up. */
  public async execute(
    input: StartSocialSignInInput | SocialSignUpRequest,
  ): Promise<StartSocialSignInOutput> {
    const signupLanguage =
      'acceptTerms' in input
        ? signUpLanguage(input.language, User.DEFAULT_LANGUAGE, User.LANGUAGE_MAX_LENGTH)
        : undefined;
    const provider = this.providers.find(input.provider);
    if (provider?.connection.provider !== input.provider) return { kind: 'unavailable' };
    const issued = this.credentials.issue();
    const secrets = this.credentials.providerSecrets(issued.state);
    let authorizationUrl: URL;
    try {
      authorizationUrl = provider.authorizationUrl({
        state: issued.state,
        pkceChallenge: secrets.pkceChallenge,
        nonce: secrets.nonce,
        ...(signupLanguage === undefined ? {} : { signUp: true as const }),
      });
    } catch {
      return { kind: 'unavailable' };
    }
    const flow = await this.work.run(async (store) => {
      const id = await store.nextFlowId();
      const flow = FederatedSignInFlow.issue(
        {
          id,
          connection: provider.connection,
          stateHash: this.credentials.digest(issued.state),
          browserBindingHash: this.credentials.digest(issued.browserBinding),
          persistent: input.rememberMe,
        },
        this.clock.now(),
      );
      if (signupLanguage === undefined) await store.insert(flow);
      else await store.insert(flow, signupLanguage);
      return flow;
    });
    return {
      kind: 'started',
      authorizationUrl: authorizationUrl.href,
      browserBinding: issued.browserBinding,
      expiresAt: new Date(flow.snapshot.expiresAtMs),
    };
  }
  // #endregion
}
