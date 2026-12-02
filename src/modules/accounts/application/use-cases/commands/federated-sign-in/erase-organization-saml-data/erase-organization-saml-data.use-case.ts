import type { OrganizationSamlDataUnitOfWork } from '../../../../ports/outbound/transactions/federation/organization-saml-data-unit-of-work.port.js';
import type { EraseOrganizationSamlDataInput } from './erase-organization-saml-data.input.js';

/**
 * Erases one batch of the SAML data of an organization deleted for good
 * (`organization.deleted.v1`): the links of accounts to its SAML connections and its replay
 * markers. The accounts stay; a session a SAML sign-in of that organization opened rechecks its
 * source membership, which organization-service no longer proves. Runs in the tenant transaction
 * of the organization context of its caller. Idempotent; resolves with the count deleted, and the
 * caller repeats it until a batch deletes nothing.
 */
export class EraseOrganizationSamlData {
  // #region Constructor
  /** Binds the tenant transaction. */
  public constructor(private readonly unitOfWork: OrganizationSamlDataUnitOfWork) {}
  // #endregion

  // #region Methods
  /** Deletes one batch and returns how many rows it deleted. */
  public execute(input: EraseOrganizationSamlDataInput): Promise<number> {
    return this.unitOfWork.eraseBatch(input.organizationId, input.limit);
  }
  // #endregion
}
