import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { keepsSignInMethod } from '../../../../../domain/policies/federated-sign-in/sign-in-method.policy.js';
import { toClientDescription } from '../../../../mappers/sessions/client-description.mapper.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { SocialLinkRecord } from '../../../../models/federated-sign-in/social-link-record.model.js';
import type { DeviceReader } from '../../../../ports/outbound/device/accounts/device-reader.port.js';
import type { SamlSignInCatalog } from '../../../../ports/outbound/federation/saml/saml-sign-in-catalog.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { FederatedMembershipAuthority } from '../../../../ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { SignInProviderStore } from '../../../../ports/outbound/transactions/federation/sign-in-provider-store.port.js';
import type { SignInProviderUnitOfWork } from '../../../../ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import { isConfiguredSocialLink } from '../../../../services/federated-sign-in/configured-provider.service.js';
import { reauthenticationRequired } from '../../../../services/two-step/recent-authentication.service.js';
import { lockActorSession } from '../../../../services/two-step/two-step-request.service.js';
import type { UnlinkSignInProviderInput } from './unlink-sign-in-provider.input.js';

/** A removal committed, or the organizations whose SAML membership must be confirmed live first. */
type Attempt =
  | { readonly kind: 'removed' }
  | { readonly kind: 'verify'; readonly organizationIds: readonly string[] };

/**
 * Removes the link of a provider from the account (`unlinkSignInProviderInternal`). After the
 * account and the session of the request, the checks run in the contract's order: an active link
 * of the provider (`sign-in-provider.not-found`), the recent authentication of the session, then,
 * under the lock of the account, a sign-in method left without it (`auth.last-sign-in-method`): a
 * password, another active link whose provider is configured, or an active SAML link whose
 * connection is configured and whose membership organization-service confirms now. A link whose
 * provider is not configured never counts and its removal is never refused. When only SAML links
 * could remain, the membership is read from organization-service outside the transaction, never
 * from the local copy alone, and every check runs again under the lock before the removal; when it
 * cannot be read, the removal fails closed and keeps the link. The revocation, the next version and
 * `user.sign-in-provider-unlinked.v1` commit together; a pending challenge bound to the link stops
 * working, sessions and trusted devices stay, and the identity can be linked again later.
 */
export class UnlinkSignInProvider {
  // #region Constructor
  /** Binds the transaction, the sessions, the configured authorities, the membership authority and the device reader. */
  public constructor(
    private readonly unitOfWork: SignInProviderUnitOfWork,
    private readonly sessions: AccountSessions,
    private readonly providers: SocialProviderCatalog,
    private readonly saml: SamlSignInCatalog | null,
    private readonly memberships: FederatedMembershipAuthority | null,
    private readonly devices: DeviceReader,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Removes the link.
   *
   * @throws {AccountRefusal} `user.not-found`, `session.not-found`, `sign-in-provider.not-found`,
   * `auth.reauthentication-required` or `auth.last-sign-in-method`.
   * @throws {MembershipUnverifiable} When organization-service cannot confirm a needed membership.
   */
  public async execute(input: UnlinkSignInProviderInput): Promise<void> {
    const first = await this.unitOfWork.run((store) => this.attempt(store, input, new Map()));
    if (first.kind === 'removed') return;
    const confirmed = await this.confirmMemberships(input, first.organizationIds);
    const second = await this.unitOfWork.run((store) => this.attempt(store, input, confirmed));
    if (second.kind !== 'removed') {
      throw new AccountRefusal({ reason: 'last-sign-in-method', provider: input.provider });
    }
  }

  /** Runs every check under the lock of the account and removes the link when a method remains. */
  private async attempt(
    store: SignInProviderStore,
    input: UnlinkSignInProviderInput,
    confirmed: ReadonlyMap<string, string>,
  ): Promise<Attempt> {
    const located = await lockActorSession(store, this.sessions, input);
    if ('reason' in located) throw new AccountRefusal(located);
    const userId = located.user.id;
    const links = await store.socialLinks(userId);
    const link = links.find(({ identity }) => identity.provider === input.provider);
    if (link === undefined) throw new AccountRefusal({ reason: 'sign-in-provider-not-found' });
    if (!located.recent) throw new AccountRefusal(await reauthenticationRequired(store, userId));
    if (isConfiguredSocialLink(this.providers, link.identity)) {
      const samlLinks = (await store.samlLinks(userId)).filter(
        ({ connection }) => (this.saml?.findByConnection(connection) ?? null) !== null,
      );
      const organizationIds = [
        ...new Set(samlLinks.map(({ connection }) => connection.organizationId)),
      ];
      const remaining = {
        password: (await store.credentials.findHash(userId)) !== null,
        enabledSocialLinks: links.filter(
          (other) => other.id !== link.id && isConfiguredSocialLink(this.providers, other.identity),
        ).length,
        confirmedSamlLinks: await this.countConfirmed(store, userId, organizationIds, confirmed),
      };
      if (!keepsSignInMethod(remaining)) {
        if (organizationIds.length === 0 || confirmed.size > 0) {
          throw new AccountRefusal({ reason: 'last-sign-in-method', provider: input.provider });
        }
        return { kind: 'verify', organizationIds };
      }
    }
    await this.remove(store, located.user, link, input);
    return { kind: 'removed' };
  }

  /**
   * Counts the SAML organizations whose membership organization-service confirmed and whose local
   * active membership, locked in this transaction, is that same membership: the match the SAML
   * callback and the federated finish require. A membership removed or replaced since the live check
   * does not count.
   */
  private async countConfirmed(
    store: SignInProviderStore,
    userId: string,
    organizationIds: readonly string[],
    confirmed: ReadonlyMap<string, string>,
  ): Promise<number> {
    let count = 0;
    for (const organizationId of organizationIds) {
      const memberId = confirmed.get(organizationId);
      if (
        memberId !== undefined &&
        (await store.activeMembershipId(userId, organizationId)) === memberId
      ) {
        count += 1;
      }
    }
    return count;
  }

  /**
   * Asks organization-service, outside any transaction, which of these organizations still count
   * the account as an active member, stopping at the first that does, and keeps the membership it
   * names. A failure to read any of them, with none confirmed, fails closed.
   *
   * @throws {MembershipUnverifiable} When no membership is confirmed and one could not be read.
   */
  private async confirmMemberships(
    input: UnlinkSignInProviderInput,
    organizationIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    let unverifiable = this.memberships === null;
    for (const organizationId of organizationIds) {
      if (this.memberships === null) break;
      try {
        const membership = await this.memberships.find(organizationId, input.userId);
        if (membership?.organizationId === organizationId) {
          return new Map([[organizationId, membership.memberId]]);
        }
      } catch {
        unverifiable = true;
      }
    }
    if (unverifiable) throw new MembershipUnverifiable();
    throw new AccountRefusal({ reason: 'last-sign-in-method', provider: input.provider });
  }

  /** Revokes the link, moves the account to its next version and appends the event. */
  private async remove(
    store: SignInProviderStore,
    user: User,
    link: SocialLinkRecord,
    input: UnlinkSignInProviderInput,
  ): Promise<void> {
    if (!(await store.revokeSocialLink(user.id, link))) {
      throw new AccountRefusal({ reason: 'sign-in-provider-not-found' });
    }
    const changed = user.changeSignInProviders();
    await store.users.update(changed);
    await store.providerEvents.unlinked(
      changed,
      { provider: link.identity.provider, accountLabel: link.accountLabel },
      toClientDescription(this.devices, input.client),
    );
  }
  // #endregion
}
