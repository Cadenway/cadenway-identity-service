import type {
  FederatedSignInFlow,
  FederatedSignInFlowState,
} from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { SamlSignInCatalog } from '../../../../ports/outbound/federation/saml/saml-sign-in-catalog.port.js';
import type { FederatedMembershipAuthority } from '../../../../ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { DesktopApprovalFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/desktop-approval-flow-unit-of-work.port.js';
import type { SocialFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import { samlRequestId } from '../../../../services/federated-sign-in/saml-request-id.service.js';
import type { CompleteSocialSignInOutput } from '../complete-social-sign-in/complete-social-sign-in.output.js';
import type { CompleteSamlSignInInput } from './complete-saml-sign-in.input.js';

/** The purpose a receipt of a re-authentication flow names. */
type ReauthenticationPurpose = 'reauthentication' | 'desktop-handoff-approval';

/**
 * Claims the SAML callback before verification and issues a receipt only for its current account
 * link. A re-authentication flow (`purpose: reauthentication`) is verified against the connection
 * bound to it, with an authentication no earlier than its `AuthnRequest`; once its RelayState and
 * browser binding match it always issues a receipt, recording whether the assertion resolved to the
 * bound link of the bound account, never why not. The finish verifies the membership. A RelayState
 * that names no federated flow is looked up among the company SSO flows that approve a desktop
 * sign-in handoff, stored apart, and completed the same way with a receipt of
 * `purpose: desktop-handoff-approval`.
 */
export class CompleteSamlSignIn {
  // #region Constructor
  /** Binds the original authority catalog, credential hashing, clock and flow transactions. */
  public constructor(
    private readonly catalog: SamlSignInCatalog,
    private readonly credentials: Pick<SocialFlowCredentials, 'receipt' | 'digest'>,
    private readonly clock: Clock,
    private readonly work: SocialFlowUnitOfWork,
    private readonly membershipAuthority: FederatedMembershipAuthority | null,
    private readonly approvalFlows: DesktopApprovalFlowUnitOfWork | null = null,
  ) {}
  // #endregion

  // #region Methods
  /** Verifies only the persisted request, then checks the link and tenant eligibility before saving. */
  public async execute(input: CompleteSamlSignInInput): Promise<CompleteSocialSignInOutput> {
    const stateHash = this.credentials.digest(input.relayState);
    const browserBindingHash = this.credentials.digest(input.browserBinding);
    const claimed = await this.claim(this.work, stateHash, browserBindingHash);
    if (claimed === undefined && this.approvalFlows !== null) {
      const approval = await this.claim(this.approvalFlows, stateHash, browserBindingHash);
      // A desktop approval flow is always a re-authentication flow; it never signs in.
      if (approval?.reauthentication === undefined) return { kind: 'refused' };
      return this.completeReauthentication(
        approval,
        stateHash,
        input.samlResponse,
        this.approvalFlows,
        'desktop-handoff-approval',
      );
    }
    if (claimed?.connection.provider !== 'saml') return { kind: 'refused' };
    if (claimed.reauthentication !== undefined) {
      return this.completeReauthentication(
        claimed,
        stateHash,
        input.samlResponse,
        this.work,
        'reauthentication',
      );
    }

    const authority = this.catalog.findByConnection(claimed.connection);
    if (authority === null) return { kind: 'refused' };
    const verification = await authority.verify({
      requestId: samlRequestId(claimed.id),
      requestIssuedAt: new Date(claimed.issuedAtMs),
      samlResponse: input.samlResponse,
    });
    if (verification.kind !== 'verified') return { kind: verification.kind };
    const { proof } = verification;

    if (this.membershipAuthority === null) {
      throw new Error('Organization membership authority is required for SAML sign-in.');
    }
    const identity = { ...claimed.connection, subject: proof.subject };
    // Read without a lock: the account is locked before its link below.
    const selectedLink = await this.work.run((store) => store.readLink(identity));
    if (selectedLink?.status !== 'active') return { kind: 'refused' };
    const membership = await this.membershipAuthority.find(
      claimed.connection.organizationId,
      selectedLink.userId,
    );
    if (membership?.organizationId !== claimed.connection.organizationId) {
      return { kind: 'refused' };
    }

    const receipt = this.credentials.receipt();
    return this.work.run(async (store) => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return { kind: 'refused' };
      // Lock order: the account (and its membership), then its link, as the federated finish takes
      // them, so two flows of the same identity never wait on each other's locks.
      if (!(await store.isEligible(selectedLink.userId, claimed.connection, membership.memberId))) {
        return { kind: 'refused' };
      }
      const link = await store.findLink(identity);
      if (
        link?.status !== 'active' ||
        link.id !== selectedLink.id ||
        link.userId !== selectedLink.userId
      ) {
        return { kind: 'refused' };
      }
      try {
        const flow = record.flow.complete(
          proof,
          link,
          this.credentials.digest(receipt),
          this.clock.now(),
          membership.memberId,
        );
        const phase = flow.snapshot.phase;
        if (phase.kind !== 'complete' || !(await store.save(flow, record.version))) {
          return { kind: 'refused' };
        }
        return { kind: 'issued', receipt, expiresAt: new Date(phase.continuation.expiresAtMs) };
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return { kind: 'refused' };
        throw error;
      }
    });
  }

  /**
   * Claims the SAML flow of the RelayState digest among `flows` for the browser binding: its state,
   * `null` when it is not a SAML flow or cannot be claimed, or `undefined` when there is none.
   */
  private claim(
    flows: DesktopApprovalFlowUnitOfWork,
    stateHash: string,
    browserBindingHash: string,
  ): Promise<FederatedSignInFlowState | null | undefined> {
    return flows.run(async (store) => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return undefined;
      if (record.flow.snapshot.connection.provider !== 'saml') return null;
      try {
        const flow = record.flow.claim(
          { provider: 'saml', stateHash, browserBindingHash },
          this.clock.now(),
        );
        return (await store.save(flow, record.version)) ? flow.snapshot : null;
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return null;
        throw error;
      }
    });
  }

  /**
   * Verifies the response of a claimed re-authentication flow of `flows` and records its outcome on
   * a receipt of `purpose`. The link is read without a lock: the finish locks and checks it again
   * before it records any proof.
   */
  private async completeReauthentication(
    claimed: FederatedSignInFlowState,
    stateHash: string,
    samlResponse: string,
    flows: DesktopApprovalFlowUnitOfWork,
    purpose: ReauthenticationPurpose,
  ): Promise<CompleteSocialSignInOutput> {
    const { connection } = claimed;
    let response: Parameters<FederatedSignInFlow['completeReauthentication']>[0] = {
      kind: 'failed',
    };
    const authority =
      connection.provider === 'saml' ? this.catalog.findByConnection(connection) : null;
    if (authority !== null) {
      const verification = await authority.verify({
        requestId: samlRequestId(claimed.id),
        requestIssuedAt: new Date(claimed.issuedAtMs),
        samlResponse,
        notAuthenticatedBefore: new Date(claimed.issuedAtMs),
      });
      if (verification.kind === 'verified') {
        const { proof } = verification;
        const link = await this.work.run((store) =>
          store.readLink({ ...connection, subject: proof.subject }),
        );
        response = { kind: 'verified', proof, link };
      }
    }
    const receipt = this.credentials.receipt();
    return flows.run(async (store) => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return { kind: 'refused' };
      try {
        const flow = record.flow.completeReauthentication(
          response,
          this.credentials.digest(receipt),
          this.clock.now(),
        );
        const phase = flow.snapshot.phase;
        if (phase.kind !== 'complete' || !(await store.save(flow, record.version))) {
          return { kind: 'refused' };
        }
        return {
          kind: 'issued',
          receipt,
          expiresAt: new Date(phase.continuation.expiresAtMs),
          purpose,
        };
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return { kind: 'refused' };
        throw error;
      }
    });
  }
  // #endregion
}
