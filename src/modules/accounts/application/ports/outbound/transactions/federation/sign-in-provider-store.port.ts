import type { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { FederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/federated-identity.value-object.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import type { SocialLinkRecord } from '../../../../models/federated-sign-in/social-link-record.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { SignInProviderEvents } from '../../messaging/federation/sign-in-provider-events.port.js';

/**
 * The account transaction of a sign-in provider operation, extended with the federated flows and
 * links of the same system transaction. Every link query names its account or exact identity.
 */
export interface SignInProviderStore extends AccountsStore {
  // #region Properties
  /** The outbox of the linked and unlinked events. */
  readonly providerEvents: SignInProviderEvents;
  // #endregion

  // #region Methods
  /** Allocates a flow identifier from the database in this transaction. */
  nextFlowId(): Promise<string>;

  /** Inserts an open flow under its unique state digest. */
  insertFlow(flow: FederatedSignInFlow): Promise<void>;

  /**
   * Locks the flow of intent `link` selected by its receipt digest; a sign-in receipt is not found,
   * and is never locked, here.
   */
  findFlowByReceiptHash(hash: string): Promise<{
    readonly flow: FederatedSignInFlow;
    readonly version: number;
    /** The application that verified the recorded identity, or `null` (see `save`). */
    readonly clientId: string | null;
  } | null>;

  /** Advances the locked flow only when its prior version still matches. */
  saveFlow(flow: FederatedSignInFlow, version: number): Promise<boolean>;

  /** Lists the active social links of the account, at most one per provider. */
  socialLinks(userId: string): Promise<readonly SocialLinkRecord[]>;

  /** Lists the active SAML links of the account, in every organization. */
  samlLinks(userId: string): Promise<readonly SamlLinkRecord[]>;

  /**
   * Locks the local copy of the account's active membership of an organization and returns its id,
   * which must match the membership organization-service confirmed for a SAML link to count.
   */
  activeMembershipId(userId: string, organizationId: string): Promise<string | null>;

  /** Locks the account that holds this exact provider identity through an active link, if any. */
  activeLinkOwner(identity: FederatedIdentity): Promise<string | null>;

  /**
   * Inserts an active link made through the application `clientId`, or answers `null` when an
   * active link already holds this identity or this provider for the account (the unique indexes
   * on active links decide under concurrency).
   */
  insertSocialLink(
    userId: string,
    identity: SocialLinkRecord['identity'],
    clientId: string | null,
    accountLabel: string | null,
  ): Promise<SocialLinkRecord | null>;

  /** Revokes an active link of the account; `false` when it is no longer active. */
  revokeSocialLink(userId: string, link: SocialLinkRecord): Promise<boolean>;
  // #endregion
}
