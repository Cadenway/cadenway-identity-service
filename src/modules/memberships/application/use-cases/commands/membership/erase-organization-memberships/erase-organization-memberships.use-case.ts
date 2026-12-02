import type { DeletedOrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import type { EraseOrganizationMembershipsInput } from './erase-organization-memberships.input.js';

/**
 * Deletes one batch of the copy of the memberships of an organization deleted for good
 * (`organization.deleted.v1`: "A consumer treats the organization's memberships as removed"),
 * removed ones included, in the tenant transaction of the organization context. Its owner then no
 * longer counts as an owner for the deletion of their account. The tombstone stays, so no late
 * event brings a membership back. Idempotent; resolves with the count deleted, and the caller
 * repeats it until a batch deletes fewer than `limit`.
 */
export class EraseOrganizationMemberships {
  // #region Constructor
  /** Binds the erasure. */
  public constructor(
    private readonly deletedOrganizations: Pick<DeletedOrganizationsUnitOfWork, 'eraseMemberships'>,
  ) {}
  // #endregion

  // #region Methods
  /** Deletes at most `limit` memberships and returns how many it deleted. */
  public execute(input: EraseOrganizationMembershipsInput): Promise<number> {
    return this.deletedOrganizations.eraseMemberships(input.organizationId, input.limit);
  }
  // #endregion
}
