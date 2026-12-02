import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { FederatedLinkOutcome } from '../../../../../domain/value-objects/federated-sign-in/federated-link-outcome.value-object.js';
import { toClientDescription } from '../../../../mappers/sessions/client-description.mapper.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { DeviceReader } from '../../../../ports/outbound/device/accounts/device-reader.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SignInProviderStore } from '../../../../ports/outbound/transactions/federation/sign-in-provider-store.port.js';
import type { SignInProviderUnitOfWork } from '../../../../ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import type { LinkedSignInProviderView } from '../../../../projections/federated-sign-in/linked-sign-in-provider.projection.js';
import { isConfiguredSocialLink } from '../../../../services/federated-sign-in/configured-provider.service.js';
import { lockActorSession } from '../../../../services/two-step/two-step-request.service.js';
import type { FinishSignInProviderLinkInput } from './finish-sign-in-provider-link.input.js';

/**
 * Redeems a link receipt and links the verified provider identity to the account
 * (`finishSignInProviderLinkInternal`). After the account and the session of the request, the
 * receipt must be an unexpired, unused receipt of intent `link` started by this account and session
 * (`auth.provider-link-expired`, nothing consumed). A matched receipt is consumed whatever follows:
 * a provider denial answers `auth.provider-link-cancelled`, a failed verification or unavailable
 * provider `auth.provider-link-failed`; for a verified identity, in the same transaction, the
 * provider is still configured (`auth.provider-not-enabled`), no active link of another account
 * holds the identity (`auth.provider-account-linked-elsewhere`, never a merge, never naming the
 * account) and the actor has no active link of the provider (`auth.provider-already-linked`). The
 * address of the provider account is never compared with the address of the account. A Microsoft
 * receipt must name the application that verified it, still the configured one
 * (`auth.provider-link-failed` otherwise). The link is stored with its label and that application,
 * and `user.sign-in-provider-linked.v1` appended, with the next version.
 */
export class FinishSignInProviderLink {
  // #region Constructor
  /** Binds the transaction, the sessions, the authorities, the receipt digester, the clock and the device reader. */
  public constructor(
    private readonly unitOfWork: SignInProviderUnitOfWork,
    private readonly sessions: AccountSessions,
    private readonly providers: SocialProviderCatalog,
    private readonly credentials: Pick<SocialFlowCredentials, 'digest'>,
    private readonly clock: Clock,
    private readonly devices: DeviceReader,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Links the provider identity and returns the new link.
   *
   * @throws {AccountRefusal} `user.not-found`, `session.not-found`, `auth.provider-link-expired`,
   * `auth.provider-link-cancelled`, `auth.provider-link-failed`, `auth.provider-not-enabled`,
   * `auth.provider-account-linked-elsewhere` or `auth.provider-already-linked`.
   */
  public async execute(input: FinishSignInProviderLinkInput): Promise<LinkedSignInProviderView> {
    const receiptHash = this.credentials.digest(input.receipt);
    // A refusal after the receipt matched commits its consumption, so it is returned, not thrown.
    const result = await this.unitOfWork.run(
      async (store): Promise<LinkedSignInProviderView | Refusal> => {
        // Lock order: the account, then the session (as a revocation locks it), then the flow.
        const located = await lockActorSession(store, this.sessions, input, true);
        if ('reason' in located) throw new AccountRefusal(located);
        const record = await store.findFlowByReceiptHash(receiptHash);
        if (record === null) throw new AccountRefusal({ reason: 'provider-link-expired' });
        let redemption: ReturnType<typeof record.flow.redeemLink>;
        try {
          redemption = record.flow.redeemLink(
            receiptHash,
            { userId: located.user.id, sessionId: input.sessionId.toLowerCase() },
            this.clock.now(),
          );
        } catch (error) {
          if (error instanceof FederatedSignInRefusedError) {
            throw new AccountRefusal({ reason: 'provider-link-expired' });
          }
          throw error;
        }
        if (!(await store.saveFlow(redemption.flow, record.version))) {
          throw new Error('The locked link flow changed during receipt redemption.');
        }
        return this.link(
          store,
          located.user,
          record.flow.snapshot.connection,
          { outcome: redemption.outcome, clientId: record.clientId },
          input,
        );
      },
    );
    if ('reason' in result) throw new AccountRefusal(result);
    return result;
  }

  /**
   * Applies the recorded outcome of a consumed receipt, and the application (`clientId`) that
   * verified its identity, in the transaction of its redemption.
   */
  private async link(
    store: SignInProviderStore,
    user: User,
    connection: FederatedConnection,
    receipt: { readonly outcome: FederatedLinkOutcome; readonly clientId: string | null },
    input: FinishSignInProviderLinkInput,
  ): Promise<LinkedSignInProviderView | Refusal> {
    if (connection.provider === 'saml') throw new Error('A link flow is always social.');
    const provider = connection.provider;
    const { outcome } = receipt;
    if (outcome.kind === 'denied') return { reason: 'provider-link-cancelled', provider };
    if (outcome.kind === 'failed') return { reason: 'provider-link-failed', provider };
    const identity = { provider, issuer: connection.issuer, subject: outcome.identity.subject };
    const configuredClientId = this.providers.find(provider)?.clientId ?? null;
    if (!isConfiguredSocialLink(this.providers, { identity, clientId: configuredClientId })) {
      return { reason: 'provider-not-enabled', provider };
    }
    // Microsoft gives each application its own subject: the receipt must name the application
    // that verified it, still the configured one, or the link could never sign in. A receipt of
    // the previous release names none.
    if (provider === 'microsoft' && receipt.clientId !== configuredClientId) {
      return { reason: 'provider-link-failed', provider };
    }
    const clientId = receipt.clientId ?? configuredClientId;
    const owner = await store.activeLinkOwner(identity);
    if (owner !== null && owner !== user.id) {
      return { reason: 'provider-account-linked-elsewhere', provider };
    }
    const links = await store.socialLinks(user.id);
    if (owner !== null || links.some((link) => link.identity.provider === provider)) {
      return { reason: 'provider-already-linked', provider };
    }
    const linked = await store.insertSocialLink(user.id, identity, clientId, outcome.accountLabel);
    if (linked === null) return { reason: 'provider-account-linked-elsewhere', provider };
    const changed = user.changeSignInProviders();
    await store.users.update(changed);
    await store.providerEvents.linked(
      changed,
      { provider, accountLabel: linked.accountLabel },
      toClientDescription(this.devices, input.client),
    );
    return {
      provider,
      accountLabel: linked.accountLabel,
      enabled: true,
      linkedAt: linked.linkedAt,
      lastUsedAt: linked.lastUsedAt,
    };
  }
  // #endregion
}
