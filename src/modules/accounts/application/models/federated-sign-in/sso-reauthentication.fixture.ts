import type { FederatedSignInFlow } from '../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { SsoReauthenticationStore } from '../../ports/outbound/transactions/federation/sso-reauthentication-store.port.js';
import type { SsoReauthenticationUnitOfWork } from '../../ports/outbound/transactions/federation/sso-reauthentication-unit-of-work.port.js';
import type { InMemoryAccounts } from '../accounts/accounts.fixture.js';
import type { ApprovalFlowTerms } from '../desktop-handoff/approval-flow-terms.model.js';
import type { CompanySso } from './company-sso.model.js';
import type { SamlLinkRecord } from './saml-link-record.model.js';

/** A SAML link as the fake database keeps it, revoked rows included. */
interface StoredSamlLink extends SamlLinkRecord {
  // #region Properties
  /** The account of the link. */
  readonly userId: string;

  /** Whether it still signs in. */
  readonly status: 'active' | 'revoked';
  // #endregion
}

/** The state the fake keeps besides the accounts, copied by every transaction. */
interface SsoReauthenticationState {
  // #region Properties
  /**
   * The flows with their versions, the `attemptSequence` of their start and, for a desktop approval
   * flow, the terms of its approval.
   */
  readonly flows: {
    flow: FederatedSignInFlow;
    version: number;
    readonly attemptSequence: number | null;
    readonly approval?: ApprovalFlowTerms;
  }[];

  /** The SAML links, the most recently used first. */
  readonly links: StoredSamlLink[];

  /** The local copy of the active memberships, by `organizationId/userId`. */
  readonly memberships: Map<string, string>;
  // #endregion
}

/**
 * A fake `SsoReauthenticationUnitOfWork` over `InMemoryAccounts`, with the commit and rollback of a
 * real transaction. The standing of an account of the company SSO only is derived from its links,
 * the configured connections and the local memberships, as the system unit of work derives it.
 */
export class InMemorySsoReauthentication implements SsoReauthenticationUnitOfWork {
  // #region Properties
  /** The committed state. */
  public state: SsoReauthenticationState = { flows: [], links: [], memberships: new Map() };

  /** `IDENTITY_SSO_REAUTHENTICATION_ENABLED`. */
  public enabled = true;

  /** The connection ids no longer configured. */
  public readonly unconfigured = new Set<string>();

  /** Ids assigned so far. */
  private ids = 0;
  // #endregion

  // #region Constructor
  /** Joins the accounts fake, whose transaction this one extends. */
  public constructor(private readonly accounts: InMemoryAccounts) {}
  // #endregion

  // #region Methods
  /** Seeds an active SAML link and the local active membership of its organization. */
  public seedLink(link: SamlLinkRecord & { readonly userId: string }, memberId: string): void {
    this.state.links.push({ ...link, status: 'active' });
    this.state.memberships.set(`${link.connection.organizationId}/${link.userId}`, memberId);
  }

  /** Runs the work in one fake transaction, committing both states only when it resolves. */
  public run<TResult>(
    work: (store: SsoReauthenticationStore) => Promise<TResult>,
  ): Promise<TResult> {
    return this.accounts.run(async (accounts) => {
      const draft: SsoReauthenticationState = {
        flows: this.state.flows.map((entry) => ({ ...entry })),
        links: [...this.state.links],
        memberships: new Map(this.state.memberships),
      };
      const configured = (connection: SamlLinkRecord['connection']): boolean =>
        !this.unconfigured.has(connection.connectionId);
      const companySso = async (userId: string): Promise<CompanySso | null> => {
        if (await accounts.hasLinkedSocialProvider(userId)) return null;
        const links = draft.links.filter(
          (link) =>
            link.userId === userId &&
            link.status === 'active' &&
            configured(link.connection) &&
            draft.memberships.has(`${link.connection.organizationId}/${userId}`),
        );
        return links.length === 0
          ? null
          : {
              enabled: this.enabled,
              links: links.map(({ id, connection }) => ({ id, connection })),
            };
      };
      const result = await work({
        ...accounts,
        companySso,
        nextFlowId: () => {
          this.ids += 1;
          return Promise.resolve(`01938f6e-0000-7000-8000-${String(this.ids).padStart(12, '0')}`);
        },
        lockFlow: (flowId) =>
          Promise.resolve(draft.flows.some(({ flow }) => flow.snapshot.id === flowId)),
        deleteSessionFlows: (sessionId) => {
          const kept = draft.flows.filter(
            ({ flow }) => flow.reauthentication?.sessionId !== sessionId,
          );
          draft.flows.splice(0, draft.flows.length, ...kept);
          return Promise.resolve();
        },
        insertFlow: (flow, attemptSequence, approval) => {
          draft.flows.push({
            flow,
            version: 1,
            attemptSequence,
            ...(approval === undefined ? {} : { approval }),
          });
          return Promise.resolve();
        },
        newestAttemptSequence: (sessionId, nowMs) => {
          const kept = draft.flows
            .filter(
              ({ flow, attemptSequence }) =>
                flow.reauthentication?.sessionId === sessionId &&
                flow.retainUntilMs > nowMs &&
                attemptSequence !== null,
            )
            .map(({ attemptSequence }) => attemptSequence ?? 0);
          return Promise.resolve(kept.length === 0 ? null : Math.max(...kept));
        },
        findFlowByReceiptHash: (hash) => {
          const entry = draft.flows.find(
            ({ flow }) =>
              flow.reauthentication !== null &&
              flow.snapshot.phase.kind === 'complete' &&
              flow.snapshot.phase.continuation.receiptHash === hash,
          );
          return Promise.resolve(entry === undefined ? null : { ...entry });
        },
        saveFlow: (flow, version) => {
          const entry = draft.flows.find((stored) => stored.flow.snapshot.id === flow.snapshot.id);
          if (entry?.version !== version) return Promise.resolve(false);
          entry.flow = flow;
          entry.version += 1;
          return Promise.resolve(true);
        },
        lockSamlLink: (userId, linkId, connection) => {
          const link = draft.links.find(
            (stored) =>
              stored.id === linkId &&
              stored.userId === userId &&
              stored.status === 'active' &&
              stored.connection.organizationId === connection.organizationId &&
              stored.connection.connectionId === connection.connectionId &&
              stored.connection.issuer === connection.issuer,
          );
          return Promise.resolve(
            link === undefined ? null : { id: link.id, connection: link.connection },
          );
        },
        activeMembershipId: (userId, organizationId) =>
          Promise.resolve(draft.memberships.get(`${organizationId}/${userId}`) ?? null),
        isConnectionConfigured: configured,
      });
      this.state = draft;
      return result;
    });
  }

  /** The committed re-authentication flows of a session. */
  public flowsOf(sessionId: string): readonly FederatedSignInFlow[] {
    return this.state.flows
      .filter(({ flow }) => flow.reauthentication?.sessionId === sessionId)
      .map(({ flow }) => flow);
  }

  /** The `attemptSequence` of each committed re-authentication flow of a session. */
  public attemptSequencesOf(sessionId: string): readonly (number | null)[] {
    return this.state.flows
      .filter(({ flow }) => flow.reauthentication?.sessionId === sessionId)
      .map(({ attemptSequence }) => attemptSequence);
  }

  /** Revokes a link, as an unlink or an organization change would. */
  public revoke(linkId: string): void {
    this.state = {
      ...this.state,
      links: this.state.links.map((link) =>
        link.id === linkId ? { ...link, status: 'revoked' } : link,
      ),
    };
  }

  /** Replaces a committed flow, as the SAML callback would advance it. */
  public replace(flow: FederatedSignInFlow): void {
    const entry = this.state.flows.find((stored) => stored.flow.snapshot.id === flow.snapshot.id);
    if (entry === undefined) throw new Error('No such flow.');
    entry.flow = flow;
    entry.version += 1;
  }
  // #endregion
}
