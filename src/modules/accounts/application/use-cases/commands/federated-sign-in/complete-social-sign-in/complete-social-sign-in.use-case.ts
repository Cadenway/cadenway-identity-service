import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import { SocialSignInProviderError } from '../../../../../domain/errors/federated-sign-in/social-sign-in-provider.error.js';
import { normalizeAccountLabel } from '../../../../../domain/policies/federated-sign-in/account-label.policy.js';
import type { VerifiedFederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/verified-federated-identity.value-object.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { RequestDeadline } from '../../../../ports/outbound/clock/accounts/request-deadline.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { SocialSignInProvider } from '../../../../ports/outbound/federation/social-sign-in/social-sign-in-provider.port.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SocialFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import { isConfiguredSocialLink } from '../../../../services/federated-sign-in/configured-provider.service.js';
import type { CompleteSocialSignInInput } from './complete-social-sign-in.input.js';
import type { CompleteSocialSignInOutput } from './complete-social-sign-in.output.js';

/** What a link callback records when the provider did not verify an identity. */
type LinkFailure = { readonly kind: 'denied' } | { readonly kind: 'failed' };

/** Rolls back a provisioned account when its continuation cannot be committed. */
class SignUpCompletionRefused extends Error {}

/**
 * The part of the caller's deadline kept, after the provider answers or is given up on, to commit
 * the receipt and answer: one short transaction on the flow (and, for a sign-in, the link and the
 * account), well under the gateway's 2-second call deadline.
 */
const RECEIPT_RESERVE_MS = 500;

/**
 * Claims a social callback before external verification and issues one continuation receipt. A
 * flow of intent `link` always gets a receipt of intent `link` once its state is claimed, recording
 * a provider denial, a response that does not verify or an unavailable provider as its outcome
 * (`completeOAuthSignInInternal`); the intent comes from the stored flow, never from the request.
 *
 * The API gateway waits 2 seconds at most for the callback and forwards what is left of it: the
 * provider gets that time less `RECEIPT_RESERVE_MS`, so a provider that stalls becomes an
 * unavailable provider (a failure recorded on the link receipt, `unavailable` for a sign-in)
 * before the gateway gives up on a state already consumed. The transaction boundary bounds its own
 * waits by the same deadline. A link receipt records the application that verified its identity,
 * which the link finish compares for Microsoft.
 */
export class CompleteSocialSignIn {
  // #region Constructor
  /**
   * Binds the catalog, server-held credential derivation, clock, transaction boundary and the
   * deadline of the current request.
   */
  public constructor(
    private readonly providers: SocialProviderCatalog,
    private readonly credentials: SocialFlowCredentials,
    private readonly clock: Clock,
    private readonly work: SocialFlowUnitOfWork,
    private readonly deadline: RequestDeadline,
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
        return (await store.save(flow, record.version))
          ? { flow, signupLanguage: record.signupLanguage }
          : null;
      } catch (error) {
        if (error instanceof FederatedSignInRefusedError) return null;
        throw error;
      }
    });
    if (claimed === null) return { kind: 'refused' };
    const linking = claimed.flow.intent === 'link';
    const connection = claimed.flow.snapshot.connection;
    const signingUp = claimed.signupLanguage !== undefined;
    if (signingUp && (linking || connection.provider !== 'github')) return { kind: 'refused' };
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
      proof = await this.verifyWithin(provider, {
        code: input.response.code,
        state: input.state,
        pkceVerifier,
        nonce,
        ...(signingUp ? { signUp: true as const } : {}),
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
    if (linking) {
      return this.issueLink(stateHash, { kind: 'verified', proof }, provider.clientId);
    }
    if (signingUp) {
      if (proof.registration === undefined || claimed.signupLanguage === undefined) {
        return { kind: 'refused' };
      }
      const { registration } = proof;
      const language = claimed.signupLanguage;
      const receipt = this.credentials.receipt();
      const identity = { ...provider.connection, subject: proof.subject };
      try {
        return await this.work.run(async (store): Promise<CompleteSocialSignInOutput> => {
          const record = await store.findByStateHash(stateHash);
          if (record?.signupLanguage !== language) return { kind: 'refused' };
          const now = this.clock.now();
          const label = normalizeAccountLabel(proof.accountLabel);
          const link = await store.provisionSignUp({
            identity,
            clientId: provider.clientId,
            email: registration.email,
            name: registration.name,
            language,
            now,
            accountLabel: label,
          });
          if (link === null) return { kind: 'refused' };
          if (!(await store.isEligible(link.userId, connection)))
            throw new SignUpCompletionRefused();
          let flow;
          try {
            flow = record.flow.complete(proof, link, this.credentials.digest(receipt), now);
          } catch (error) {
            if (error instanceof FederatedSignInRefusedError) throw new SignUpCompletionRefused();
            throw error;
          }
          const phase = flow.snapshot.phase;
          if (phase.kind !== 'complete' || !(await store.save(flow, record.version, label))) {
            throw new SignUpCompletionRefused();
          }
          return { kind: 'issued', receipt, expiresAt: new Date(phase.continuation.expiresAtMs) };
        });
      } catch (error) {
        if (
          error instanceof SignUpCompletionRefused ||
          error instanceof FederatedSignInRefusedError
        )
          return { kind: 'refused' };
        throw error;
      }
    }
    const receipt = this.credentials.receipt();
    const identity = { ...provider.connection, subject: proof.subject };
    return this.work.run(async (store) => {
      const record = await store.findByStateHash(stateHash);
      if (record === null) return { kind: 'refused' };
      // Lock order: the account, then its link, as a removal of the link takes them. The link is
      // read without a lock to learn its account, then locked and checked again.
      const owner = await store.readLink(identity);
      if (owner === null || !(await store.isEligible(owner.userId, connection))) {
        return { kind: 'refused' };
      }
      const link = await store.findLink(identity);
      if (
        link?.id !== owner.id ||
        link.userId !== owner.userId ||
        link.identity.provider === 'saml' ||
        !isConfiguredSocialLink(this.providers, {
          identity: link.identity,
          clientId: link.clientId,
        })
      ) {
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

  /**
   * Verifies the code within the caller's deadline less `RECEIPT_RESERVE_MS`: the provider's
   * requests are aborted and the verification answers an `unavailable` provider error once that
   * time is spent, whether or not the adapter honours the signal. Without a deadline (outside a
   * request) only the adapter's own timeout applies.
   */
  private async verifyWithin(
    provider: SocialSignInProvider,
    request: Omit<Parameters<SocialSignInProvider['verify']>[0], 'signal'>,
  ): Promise<VerifiedFederatedIdentity> {
    const remainingMs = this.deadline.remainingMs();
    const controller = new AbortController();
    if (remainingMs === undefined)
      return provider.verify({ ...request, signal: controller.signal });
    const budgetMs = Math.floor(remainingMs - RECEIPT_RESERVE_MS);
    if (budgetMs <= 0) throw new SocialSignInProviderError('unavailable');
    const expired = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          reject(new SocialSignInProviderError('unavailable'));
        },
        { once: true },
      );
    });
    const timer = setTimeout(() => {
      controller.abort();
    }, budgetMs);
    const verification = provider.verify({ ...request, signal: controller.signal });
    // A verification that settles after the deadline has nobody left to answer.
    verification.catch(() => undefined);
    try {
      return await Promise.race([verification, expired]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Records the outcome of a claimed link flow on a new receipt of intent `link`, with the
   * application (`clientId`) that verified a verified identity, which the link finish compares.
   */
  private async issueLink(
    stateHash: string,
    response:
      LinkFailure | { readonly kind: 'verified'; readonly proof: VerifiedFederatedIdentity },
    clientId?: string,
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
        if (
          phase.kind !== 'complete' ||
          !(await store.save(flow, record.version, undefined, clientId))
        ) {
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
