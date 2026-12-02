import type { User } from '../../../domain/aggregates/account/user.aggregate.js';
import type { FederatedSignInFlow } from '../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { SignInProviderStore } from '../../ports/outbound/transactions/federation/sign-in-provider-store.port.js';
import type { SignInProviderUnitOfWork } from '../../ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import type { InMemoryAccounts } from '../accounts/accounts.fixture.js';
import type { ClientDescription } from '../sessions/client-description.model.js';
import type { SamlLinkRecord } from './saml-link-record.model.js';
import type { SignInProviderChange } from './sign-in-provider-change.model.js';
import type { SocialLinkRecord } from './social-link-record.model.js';

/** A link as the fake database keeps it, revoked rows included. */
interface StoredLink extends SocialLinkRecord {
  // #region Properties
  /** The account of the link. */
  readonly userId: string;

  /** Whether it still signs in. */
  readonly status: 'active' | 'revoked';
  // #endregion
}

/** A linked or unlinked event appended to the fake outbox. */
interface ProviderEvent {
  // #region Properties
  /** The event name. */
  readonly name: 'user.sign-in-provider-linked.v1' | 'user.sign-in-provider-unlinked.v1';

  /** The account at the version of the event. */
  readonly user: User;

  /** The provider and label. */
  readonly change: SignInProviderChange;

  /** The browser of the change. */
  readonly client: ClientDescription;
  // #endregion
}

/** The state the fake keeps besides the accounts, copied by every transaction. */
interface ProviderState {
  // #region Properties
  /** The social links, revoked included. */
  readonly links: StoredLink[];

  /** The active SAML links. */
  readonly samlLinks: (SamlLinkRecord & { readonly userId: string })[];

  /** The flows with their versions and the application that verified their identity. */
  readonly flows: { flow: FederatedSignInFlow; version: number; clientId: string | null }[];

  /** The appended events. */
  readonly events: ProviderEvent[];
  // #endregion
}

/**
 * A fake `SignInProviderUnitOfWork` over `InMemoryAccounts`, with the commit and rollback of a real
 * transaction and the two unique rules on active links.
 */
export class InMemorySignInProviders implements SignInProviderUnitOfWork {
  // #region Properties
  /** The committed state. */
  public state: ProviderState = { links: [], samlLinks: [], flows: [], events: [] };

  /** The local copy of the active memberships, by `organizationId/userId`. */
  public readonly memberships = new Map<string, string>();

  /** Ids assigned so far. */
  private ids = 0;
  // #endregion

  // #region Constructor
  /** Joins the accounts fake, whose transaction this one extends. */
  public constructor(
    private readonly accounts: InMemoryAccounts,
    private readonly now: () => Date,
  ) {}
  // #endregion

  // #region Methods
  /** Seeds an active social link. */
  public seedLink(
    userId: string,
    identity: SocialLinkRecord['identity'],
    accountLabel: string | null = null,
    clientId: string | null = null,
  ): StoredLink {
    this.ids += 1;
    const link: StoredLink = {
      id: `link-${String(this.ids)}`,
      userId,
      identity,
      clientId,
      accountLabel,
      linkedAt: this.now(),
      lastUsedAt: null,
      status: 'active',
    };
    this.state.links.push(link);
    return link;
  }

  /** Seeds an active SAML link. */
  public seedSamlLink(userId: string, connection: SamlLinkRecord['connection']): void {
    this.ids += 1;
    this.state.samlLinks.push({ id: `saml-${String(this.ids)}`, userId, connection });
  }

  /** Seeds a flow, as the start or the callback would have stored it. */
  public seedFlow(flow: FederatedSignInFlow, clientId: string | null = null): void {
    this.state.flows.push({ flow, version: 1, clientId });
  }

  /** Runs the work on copies of both states, committed when it resolves. */
  public run<TResult>(work: (store: SignInProviderStore) => Promise<TResult>): Promise<TResult> {
    return this.accounts.run(async (accounts) => {
      const draft: ProviderState = {
        links: [...this.state.links],
        samlLinks: [...this.state.samlLinks],
        flows: this.state.flows.map((entry) => ({ ...entry })),
        events: [...this.state.events],
      };
      const result = await work({ ...accounts, ...this.storeOf(draft) });
      this.state = draft;
      return result;
    });
  }

  private storeOf(draft: ProviderState): Omit<SignInProviderStore, keyof InMemoryAccountsStore> {
    const active = (link: StoredLink): boolean => link.status === 'active';
    return {
      providerEvents: {
        linked: (user, change, client) => {
          draft.events.push({ name: 'user.sign-in-provider-linked.v1', user, change, client });
          return Promise.resolve();
        },
        unlinked: (user, change, client) => {
          draft.events.push({ name: 'user.sign-in-provider-unlinked.v1', user, change, client });
          return Promise.resolve();
        },
      },
      nextFlowId: () => {
        this.ids += 1;
        return Promise.resolve(`flow-${String(this.ids)}`);
      },
      insertFlow: (flow) => {
        draft.flows.push({ flow, version: 1, clientId: null });
        return Promise.resolve();
      },
      findFlowByReceiptHash: (hash) => {
        const entry = draft.flows.find(({ flow }) => {
          const { phase } = flow.snapshot;
          return (
            flow.intent === 'link' &&
            phase.kind === 'complete' &&
            phase.continuation.receiptHash === hash
          );
        });
        return Promise.resolve(entry === undefined ? null : { ...entry });
      },
      saveFlow: (flow, version) => {
        const entry = draft.flows.find(
          (candidate) => candidate.flow.snapshot.id === flow.snapshot.id,
        );
        if (entry?.version !== version) return Promise.resolve(false);
        entry.flow = flow;
        entry.version += 1;
        return Promise.resolve(true);
      },
      socialLinks: (userId) =>
        Promise.resolve(draft.links.filter((link) => link.userId === userId && active(link))),
      samlLinks: (userId) =>
        Promise.resolve(draft.samlLinks.filter((link) => link.userId === userId)),
      activeMembershipId: (userId, organizationId) =>
        Promise.resolve(this.memberships.get(`${organizationId}/${userId}`) ?? null),
      activeLinkOwner: (identity) =>
        Promise.resolve(
          draft.links.find(
            (link) =>
              active(link) &&
              link.identity.provider === identity.provider &&
              link.identity.issuer === identity.issuer &&
              link.identity.subject === identity.subject,
          )?.userId ?? null,
        ),
      insertSocialLink: (userId, identity, clientId, accountLabel) => {
        const taken = draft.links.some(
          (link) =>
            active(link) &&
            ((link.identity.provider === identity.provider &&
              link.identity.issuer === identity.issuer &&
              link.identity.subject === identity.subject) ||
              (link.userId === userId && link.identity.provider === identity.provider)),
        );
        if (taken) return Promise.resolve(null);
        this.ids += 1;
        const link: StoredLink = {
          id: `link-${String(this.ids)}`,
          userId,
          identity,
          clientId,
          accountLabel,
          linkedAt: this.now(),
          lastUsedAt: null,
          status: 'active',
        };
        // One row per identity: a revoked row of the identity is reactivated, as the database does.
        const revoked = draft.links.findIndex(
          (candidate) =>
            candidate.identity.provider === identity.provider &&
            candidate.identity.issuer === identity.issuer &&
            candidate.identity.subject === identity.subject,
        );
        if (revoked === -1) draft.links.push(link);
        else draft.links[revoked] = link;
        return Promise.resolve(link);
      },
      revokeSocialLink: (userId, revoked) => {
        const index = draft.links.findIndex(
          (link) => link.id === revoked.id && link.userId === userId && active(link),
        );
        const current = draft.links[index];
        if (current === undefined) return Promise.resolve(false);
        draft.links[index] = { ...current, status: 'revoked' };
        return Promise.resolve(true);
      },
    };
  }
  // #endregion
}

/** The members `InMemoryAccounts` already provides. */
type InMemoryAccountsStore = Parameters<Parameters<InMemoryAccounts['run']>[0]>[0];
