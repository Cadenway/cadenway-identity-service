import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SignInProviderUnitOfWork } from '../../../../ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import { reauthenticationRequired } from '../../../../services/two-step/recent-authentication.service.js';
import { lockActorSession } from '../../../../services/two-step/two-step-request.service.js';
import type { StartSocialSignInOutput } from '../start-social-sign-in/start-social-sign-in.output.js';
import type { StartSignInProviderLinkInput } from './start-sign-in-provider-link.input.js';

/**
 * Starts the federated flow of intent `link` (`startSignInProviderLinkInternal`): state, S256
 * PKCE, nonce, browser binding and at most ten minutes, as a sign-in start, bound to the actor and
 * the session. After the account and the session of the request, the checks run in the contract's
 * order: the provider is configured (`auth.provider-not-enabled`), the actor has no active link of
 * it (`auth.provider-already-linked`), then the recent authentication of the session. This is the
 * only way to create a flow of intent `link`.
 */
export class StartSignInProviderLink {
  // #region Constructor
  /** Binds the transaction, the sessions, the configured authorities, their credentials and the clock. */
  public constructor(
    private readonly unitOfWork: SignInProviderUnitOfWork,
    private readonly sessions: AccountSessions,
    private readonly providers: SocialProviderCatalog,
    private readonly credentials: SocialFlowCredentials | null,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Commits the open flow with only hashed browser credentials and returns the redirect.
   *
   * @throws {AccountRefusal} `user.not-found`, `session.not-found`, `auth.provider-not-enabled`,
   * `auth.provider-already-linked` or `auth.reauthentication-required`.
   */
  public async execute(input: StartSignInProviderLinkInput): Promise<StartSocialSignInOutput> {
    return this.unitOfWork.run(async (store): Promise<StartSocialSignInOutput> => {
      const located = await lockActorSession(store, this.sessions, input);
      if ('reason' in located) throw new AccountRefusal(located);
      const provider = this.providers.find(input.provider);
      if (provider?.connection.provider !== input.provider || this.credentials === null) {
        throw new AccountRefusal({ reason: 'provider-not-enabled', provider: input.provider });
      }
      const links = await store.socialLinks(located.user.id);
      if (links.some((link) => link.identity.provider === input.provider)) {
        throw new AccountRefusal({ reason: 'provider-already-linked', provider: input.provider });
      }
      if (!located.recent) {
        throw new AccountRefusal(await reauthenticationRequired(store, located.user.id));
      }
      const issued = this.credentials.issue();
      const secrets = this.credentials.providerSecrets(issued.state);
      let authorizationUrl: URL;
      try {
        authorizationUrl = provider.authorizationUrl({
          state: issued.state,
          pkceChallenge: secrets.pkceChallenge,
          nonce: secrets.nonce,
        });
      } catch {
        return { kind: 'unavailable' };
      }
      const flow = FederatedSignInFlow.issue(
        {
          id: await store.nextFlowId(),
          connection: provider.connection,
          stateHash: this.credentials.digest(issued.state),
          browserBindingHash: this.credentials.digest(issued.browserBinding),
          persistent: false,
          link: { userId: located.user.id, sessionId: input.sessionId.toLowerCase() },
        },
        this.clock.now(),
      );
      await store.insertFlow(flow);
      return {
        kind: 'started',
        authorizationUrl: authorizationUrl.href,
        browserBinding: issued.browserBinding,
        expiresAt: new Date(flow.snapshot.expiresAtMs),
      };
    });
  }
  // #endregion
}
