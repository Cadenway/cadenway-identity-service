import type { MembershipChange } from '../../../../../domain/value-objects/membership/membership-change.value-object.js';
import type { MembershipRepository } from '../../../../ports/outbound/persistence/membership/membership-repository.port.js';
import type { DeletedOrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import type { MembershipsUnitOfWork } from '../../../../ports/outbound/transactions/membership/memberships-unit-of-work.port.js';
import { applyMembershipChangeTo } from '../../../../services/membership/membership-changes.service.js';
import type { ApplyOwnershipTransferInput } from './apply-ownership-transfer.input.js';

/**
 * Class ApplyOwnershipTransfer
 *
 * @description
 * Applies an `organization.ownership-transferred.v1` to the copy of the memberships: the membership
 * of the new owner takes the role `owner` and that of the previous owner the role `admin`, each by
 * its `membershipVersion`, exactly as a `member.role-changed.v1` of that version
 * (`asyncapi/organization-service.yaml`). Idempotent and ordered with the member events: a change
 * whose version the copy already holds, or a later one, changes nothing, and a removed membership
 * stays removed. Both changes run in the one tenant transaction the deduplicator of the kit opened
 * for the organization of the event and records its id in, so they commit together with it. The
 * two rows are locked in the order of their ids, so that two events locking the same memberships
 * cannot deadlock. A transfer of an organization deleted for good is dropped, as every later
 * event of it, read in the transaction of the event under the lock of its tombstone.
 */
export class ApplyOwnershipTransfer {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The tenant transaction of the event.
   *
   * @type {MembershipsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: MembershipsUnitOfWork;

  /** The tombstones of the organizations deleted for good, in the same transaction. */
  private readonly deletedOrganizations: Pick<DeletedOrganizationsUnitOfWork, 'isDeleted'>;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transaction port.
   *
   * @param {MembershipsUnitOfWork} unitOfWork - The tenant transaction of the event.
   * @param {Pick<DeletedOrganizationsUnitOfWork, 'isDeleted'>} deletedOrganizations - The
   * tombstones of the organizations deleted for good.
   * @constructor
   */
  public constructor(
    unitOfWork: MembershipsUnitOfWork,
    deletedOrganizations: Pick<DeletedOrganizationsUnitOfWork, 'isDeleted'>,
  ) {
    this.unitOfWork = unitOfWork;
    this.deletedOrganizations = deletedOrganizations;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Applies the two changes of the transfer.
   *
   * @param {ApplyOwnershipTransferInput} input - The transfer.
   * @returns {Promise<void>} Resolves once both are applied, or skipped.
   * @throws {MembershipMismatchError} When a membership is stored under another organization or
   * account: nothing of the event is applied, and the kit retries it, then keeps it as a dead
   * letter.
   */
  public async execute(input: ApplyOwnershipTransferInput): Promise<void> {
    const changes: MembershipChange[] = [
      {
        kind: 'role-changed',
        organizationId: input.organizationId,
        memberId: input.newOwner.memberId,
        userId: input.newOwner.userId,
        role: 'owner',
        version: input.newOwner.membershipVersion,
        occurredAt: input.occurredAt,
      },
      {
        kind: 'role-changed',
        organizationId: input.organizationId,
        memberId: input.previousOwner.memberId,
        userId: input.previousOwner.userId,
        role: 'admin',
        version: input.previousOwner.membershipVersion,
        occurredAt: input.occurredAt,
      },
    ];
    changes.sort((left: MembershipChange, right: MembershipChange): number =>
      left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0,
    );
    await this.unitOfWork.run(async (memberships: MembershipRepository): Promise<void> => {
      if (await this.deletedOrganizations.isDeleted(input.organizationId)) {
        return;
      }
      for (const change of changes) {
        await applyMembershipChangeTo(memberships, change);
      }
    });
  }
  // #endregion
}
