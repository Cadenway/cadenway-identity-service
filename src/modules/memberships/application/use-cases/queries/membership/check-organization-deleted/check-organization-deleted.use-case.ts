import type { MembershipRepository } from '../../../../ports/outbound/persistence/membership/membership-repository.port.js';
import type { MembershipsUnitOfWork } from '../../../../ports/outbound/transactions/membership/memberships-unit-of-work.port.js';
import type { CheckOrganizationDeletedInput } from './check-organization-deleted.input.js';

/**
 * Class CheckOrganizationDeleted
 *
 * @description
 * Whether an organization was deleted for good, read from its tombstone under the shared advisory
 * lock of the organization that `RecordDeletedOrganization` takes exclusively. Run in the system
 * transaction of a writer of data of the organization, it joins it and holds the lock until that
 * transaction ends: a writer that read no tombstone commits before the tombstone can, so the
 * erasure enqueued with the tombstone deletes what it wrote; a writer that starts later waits for
 * the tombstone and reads it.
 */
export class CheckOrganizationDeleted {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transaction of the caller, joined.
   *
   * @type {MembershipsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: MembershipsUnitOfWork;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the unit of work of the copy of the memberships.
   *
   * @param {MembershipsUnitOfWork} unitOfWork - The transaction of the caller, joined.
   * @constructor
   */
  public constructor(unitOfWork: MembershipsUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Takes the shared lock of the organization and reads its tombstone.
   *
   * @param {CheckOrganizationDeletedInput} input - The organization.
   * @returns {Promise<boolean>} `true` once the organization is deleted for good.
   */
  public execute(input: CheckOrganizationDeletedInput): Promise<boolean> {
    return this.unitOfWork.run((memberships: MembershipRepository): Promise<boolean> =>
      memberships.isOrganizationDeleted(input.organizationId),
    );
  }
  // #endregion
}
