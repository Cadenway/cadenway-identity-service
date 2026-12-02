import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import { SocialSignInProviderError } from '../../../../../domain/errors/federated-sign-in/social-sign-in-provider.error.js';
import { normalizeAccountLabel } from '../../../../../domain/policies/federated-sign-in/account-label.policy.js';
import type { VerifiedFederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/verified-federated-identity.value-object.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SocialFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import type { CompleteSocialSignInInput } from './complete-social-sign-in.input.js';
import type { CompleteSocialSignInOutput } from './complete-social-sign-in.output.js';

/** What a link callback records when the provider did not verify an identity. */
type LinkFailure = { readonly kind: 'denied' } | { readonly kind: 'failed' };

/**
 * Claims a social callback before external verification and issues one continuation receipt. A
 * flow of intent `link` always gets a receipt of intent `link` once its state is claimed, recording
 * a provider denial, a response that does not verify or an unavailable provider as its outcome
 * (`completeOAuthSignInInternal`); the intent comes from the stored flow, never from the request.
 */
export class CompleteSocialSignIn {
  // #region Constructor
  /** Binds the catalog, server-held credential derivation, clock and transaction boundary. */
  public constructor(
    private readonly providers: SocialProviderCatalog,
    private readonly credentials: SocialFlowCredentials,
    private readonly clock: Clock,
    private readonly work: SocialFlowUnitOfWork,
  ) {}
  // #endregion

  // #region Methods
  /** Consumes matching state even on provider refusal and never opens a session. */
  public async execute(input: CompleteSocialSignInInput): Promise<CompleteSocialSignInOutput> {
    const stateHash = this.credentials.digest(input.state);
    const browserBindingHash = this.credentials.digest(input.browserBinding);
    const claimed = await this.work.run(async (store) => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return null;
      try {
        const flow = record.flow.claim(
          { provider: input.provider, stateHash, browserBindingHash },
          this.clock.now(),
        );
        return (await store.save(flow, record.version)) ? flow : null;
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return null;
        throw error;
      }
    });
    if (claimed === null) return { kind: 'refused' };
    const linking = claimed.intent === 'link';
    const connection = claimed.snapshot.connection;
    const fail = (sign: 'refused' | 'unavailable', link: LinkFailure) =>
      linking ? this.issueLink(stateHash, link) : Promise.resolve({ kind: sign } as const);
    if (input.response.outcome === 'denied') return fail('refused', { kind: 'denied' });
    const provider = this.providers.find(input.provider);
    if (
      provider?.connection.provider !== connection.provider ||
      provider.connection.issuer !== connection.issuer
    )
      return fail('unavailable', { kind: 'failed' });
    let proof: VerifiedFederatedIdentity;
    try {
      const { pkceVerifier, nonce } = this.credentials.providerSecrets(input.state);
      proof = await provider.verify({
        code: input.response.code,
        state: input.state,
        pkceVerifier,
        nonce,
      });
    } catch (error) {
      if (error instanceof SocialSignInProviderError && error.kind === 'refused')
        return fail('refused', { kind: 'failed' });
      return fail('unavailable', { kind: 'failed' });
    }
    if (
      proof.connection.provider !== connection.provider ||
      proof.connection.issuer !== connection.issuer
    ) {
      return fail('refused', { kind: 'failed' });
    }
    if (linking) return this.issueLink(stateHash, { kind: 'verified', proof });
    const receipt = this.credentials.receipt();
    return this.work.run(async (store) => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return { kind: 'refused' };
      const link = await store.findLink({ ...proof.connection, subject: proof.subject });
      if (link === null || !(await store.isEligible(link.userId, connection))) {
        return { kind: 'refused' };
      }
      try {
        const flow = record.flow.complete(
          proof,
          link,
          this.credentials.digest(receipt),
          this.clock.now(),
        );
        const label = normalizeAccountLabel(proof.accountLabel);
        if (!(await store.save(flow, record.version, label))) return { kind: 'refused' };
        const phase = flow.snapshot.phase;
        if (phase.kind !== 'complete') return { kind: 'refused' };
        return { kind: 'issued', receipt, expiresAt: new Date(phase.continuation.expiresAtMs) };
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return { kind: 'refused' };
        throw error;
      }
    });
  }

  /** Records the outcome of a claimed link flow on a new receipt of intent `link`. */
  private async issueLink(
    stateHash: string,
    response:
      LinkFailure | { readonly kind: 'verified'; readonly proof: VerifiedFederatedIdentity },
  ): Promise<CompleteSocialSignInOutput> {
    const receipt = this.credentials.receipt();
    return this.work.run(async (store): Promise<CompleteSocialSignInOutput> => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return { kind: 'refused' };
      try {
        const flow = record.flow.completeLink(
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
          intent: 'link',
        };
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return { kind: 'refused' };
        throw error;
      }
    });
  }
  // #endregion
}
