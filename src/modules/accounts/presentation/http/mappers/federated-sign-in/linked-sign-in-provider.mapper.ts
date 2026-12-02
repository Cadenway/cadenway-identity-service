import type {
  LinkedSignInProvider,
  LinkedSignInProviders,
} from '@cadenway/contracts/types/internal/identity-service';

import type { LinkedSignInProviderView } from '../../../../application/projections/federated-sign-in/linked-sign-in-provider.projection.js';
import type { LinkedSignInProvidersView } from '../../../../application/projections/federated-sign-in/linked-sign-in-providers.projection.js';

/** Maps one link to `LinkedSignInProvider`, instants in ISO 8601 UTC. */
export function toLinkedSignInProvider(view: LinkedSignInProviderView): LinkedSignInProvider {
  return {
    provider: view.provider,
    accountLabel: view.accountLabel,
    enabled: view.enabled,
    linkedAt: view.linkedAt.toISOString(),
    lastUsedAt: view.lastUsedAt?.toISOString() ?? null,
  };
}

/** Maps the card to `LinkedSignInProviders`. */
export function toLinkedSignInProviders(view: LinkedSignInProvidersView): LinkedSignInProviders {
  return { items: view.items.map(toLinkedSignInProvider), hasPassword: view.hasPassword };
}
