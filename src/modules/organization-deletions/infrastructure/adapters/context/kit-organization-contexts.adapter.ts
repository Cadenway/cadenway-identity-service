import { runWithOrganizationContext } from '@cadenway/nest-common';

import type { OrganizationContexts } from '../../../application/ports/outbound/context/organization-deletion/organization-contexts.port.js';

/**
 * `OrganizationContexts` on the organization context of `@cadenway/nest-common`, for the trusted
 * entry points of this module that are not HTTP requests: its own jobs and the export of
 * organization-service. The actor is the system actor of this service, without role or scopes.
 */
export class KitOrganizationContexts implements OrganizationContexts {
  // #region Methods
  /** Runs `work` in the context of the organization. */
  public runIn<TResult>(organizationId: string, work: () => Promise<TResult>): Promise<TResult> {
    return runWithOrganizationContext(
      {
        organizationId,
        actor: { type: 'system', id: 'identity-service' },
        role: null,
        scopes: [],
      },
      work,
    );
  }
  // #endregion
}
