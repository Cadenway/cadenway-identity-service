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
 * password, another active link whose provider is configured (for Microsoft, through the
 * application the link was made with: `isConfiguredSocialLink`), or an active SAML link whose
 * connection is configured and whose membership organization-service confirms now. A link that is
 * not configured that way never counts and its removal is never refused. When only SAML links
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
   * Removes the link. When only SAML links could remain, each of their organizations is tried in
   * turn: its membership is read from organization-service outside any transaction, then every
   * check runs again under the locks, the SAML link counting only when the local active membership
   * is the confirmed one. The first that holds removes the link.
   *
   * @throws {AccountRefusal} `user.not-found`, `session.not-found`, `sign-in-provider.not-found`,
   * `auth.reauthentication-required` or `auth.last-sign-in-method`.
   * @throws {MembershipUnverifiable} When no organization held and one could not be read.
   */
  public async execute(input: UnlinkSignInProviderInput): Promise<void> {
    const first = await this.unitOfWork.run((store) => this.attempt(store, input, null));
    if (first.kind === 'removed') return;
    let unresolved = false;
    for (const organizationId of first.organizationIds) {
      const memberId = await this.liveMemberId(organizationId, input.userId);
      if (memberId === undefined) {
        unresolved = true;
        continue;
      }
      if (memberId === null) continue;
      const confirmed = { organizationId, memberId };
      const next = await this.unitOfWork.run((store) => this.attempt(store, input, confirmed));
      if (next.kind === 'removed') return;
    }
    if (unresolved) throw new MembershipUnverifiable();
    throw new AccountRefusal({ reason: 'last-sign-in-method', provider: input.provider });
  }

  /**
   * Runs every check under the locks of the account and the session and removes the link when a
   * method remains; a SAML link counts only for the `confirmed` membership, and only when the
   * locked local active membership of its organization is that member.
   */
  private async attempt(
    store: SignInProviderStore,
    input: UnlinkSignInProviderInput,
    confirmed: { readonly organizationId: string; readonly memberId: string } | null,
  ): Promise<Attempt> {
    // Lock order: the account, then the session (as a revocation locks it), then the links.
    const located = await lockActorSession(store, this.sessions, input, true);
    if ('reason' in located) throw new AccountRefusal(located);
    const userId = located.user.id;
    const links = await store.socialLinks(userId);
    const link = links.find(({ identity }) => identity.provider === input.provider);
    if (link === undefined) throw new AccountRefusal({ reason: 'sign-in-provider-not-found' });
    if (!located.recent) throw new AccountRefusal(await reauthenticationRequired(store, userId));
    if (isConfiguredSocialLink(this.providers, link)) {
      const samlLinks = (await store.samlLinks(userId)).filter(
        ({ connection }) => (this.saml?.findByConnection(connection) ?? null) !== null,
      );
      const organizationIds = [
        ...new Set(samlLinks.map(({ connection }) => connection.organizationId)),
      ];
      const remaining = {
        password: (await store.credentials.findHash(userId)) !== null,
        enabledSocialLinks: links.filter(
          (other) => other.id !== link.id && isConfiguredSocialLink(this.providers, other),
        ).length,
        confirmedSamlLinks:
          confirmed !== null &&
          organizationIds.includes(confirmed.organizationId) &&
          (await store.activeMembershipId(userId, confirmed.organizationId)) === confirmed.memberId
            ? 1
            : 0,
      };
      if (!keepsSignInMethod(remaining)) {
        if (organizationIds.length === 0) {
          throw new AccountRefusal({ reason: 'last-sign-in-method', provider: input.provider });
        }
        return { kind: 'verify', organizationIds };
      }
    }
    await this.remove(store, located.user, link, input);
    return { kind: 'removed' };
  }

  /**
   * Reads, outside any transaction, the member organization-service holds for the account in the
   * organization: its id, `null` for a confirmed absence, `undefined` when it cannot be read.
   */
  private async liveMemberId(
    organizationId: string,
    userId: string,
  ): Promise<string | null | undefined> {
    if (this.memberships === null) return undefined;
    try {
      const membership = await this.memberships.find(organizationId, userId);
      return membership?.organizationId === organizationId ? membership.memberId : null;
    } catch {
      return undefined;
    }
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
