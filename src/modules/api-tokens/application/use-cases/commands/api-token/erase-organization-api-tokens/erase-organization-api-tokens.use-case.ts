import type { ApiTokenRepository } from '../../../../ports/outbound/persistence/api-token/api-token-repository.port.js';
import type { ApiTokensUnitOfWork } from '../../../../ports/outbound/transactions/api-token/api-tokens-unit-of-work.port.js';
import type { EraseOrganizationApiTokensInput } from './erase-organization-api-tokens.input.js';

/**
 * Deletes one batch of the personal API tokens of an organization deleted for good
 * (`organization.deleted.v1`, "Personal API tokens of an organization whose deletion was
 * cancelled" of `openapi/internal/identity-service.yaml`). Runs in the tenant transaction of the
 * organization context of its caller, the erasure of the organization-deletions module, so the
 * policy of `api_tokens` limits it to that organization, which the query also names. Idempotent:
 * a batch that finds nothing deletes nothing. Resolves with the count deleted; the caller repeats
 * it until a batch deletes fewer than `limit`.
 */
export class EraseOrganizationApiTokens {
  // #region Constructor
  /** Binds the tenant transaction. */
  public constructor(private readonly unitOfWork: ApiTokensUnitOfWork) {}
  // #endregion

  // #region Methods
  /** Deletes at most `limit` tokens of the organization and returns how many it deleted. */
  public execute(input: EraseOrganizationApiTokensInput): Promise<number> {
    return this.unitOfWork.run((tokens: ApiTokenRepository): Promise<number> =>
      tokens.eraseBatchOfOrganization(input.organizationId, input.limit),
    );
  }
  // #endregion
}
