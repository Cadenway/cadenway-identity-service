import type { DeletedOrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import type { RecordDeletedOrganizationInput } from './record-deleted-organization.input.js';

/**
 * Records the tombstone of an organization deleted for good in the copy of the memberships, so
 * that a late `member.joined.v1`, `member.role-changed.v1`, `member.removed.v1` or
 * `organization.ownership-transferred.v1` of it changes nothing ("Ordering of the deletion
 * events", `asyncapi/organization-service.yaml`). Joins the tenant transaction of its caller, the
 * one that applies `organization.deleted.v1`. Idempotent.
 */
export class RecordDeletedOrganization {
  // #region Constructor
  /** Binds the tombstones. */
  public constructor(
    private readonly deletedOrganizations: Pick<DeletedOrganizationsUnitOfWork, 'record'>,
  ) {}
  // #endregion

  // #region Methods
  /** Records the tombstone once. */
  public execute(input: RecordDeletedOrganizationInput): Promise<void> {
    return this.deletedOrganizations.record(input.organizationId, input.deletedAt);
  }
  // #endregion
}
