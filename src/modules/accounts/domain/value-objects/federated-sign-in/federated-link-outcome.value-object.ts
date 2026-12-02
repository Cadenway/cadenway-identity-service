import type { FederatedIdentity } from './federated-identity.value-object.js';

/**
 * What the provider callback of a flow of intent `link` recorded on its receipt
 * (`completeOAuthSignInInternal`): a verified identity with its display label, a provider denial,
 * or a response that did not verify or an unavailable provider. The link finish reports it.
 */
export type FederatedLinkOutcome =
  | {
      readonly kind: 'verified';
      readonly identity: FederatedIdentity;
      readonly accountLabel: string | null;
    }
  | { readonly kind: 'denied' }
  | { readonly kind: 'failed' };
