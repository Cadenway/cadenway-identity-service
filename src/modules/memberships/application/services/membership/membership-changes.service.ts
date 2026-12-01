import { Membership } from '../../../domain/aggregates/membership/membership.aggregate.js';
import { MembershipMismatchError } from '../../../domain/errors/membership/membership-mismatch.error.js';
import type { MembershipChange } from '../../../domain/value-objects/membership/membership-change.value-object.js';
import type { MembershipRepository } from '../../ports/outbound/persistence/membership/membership-repository.port.js';

/**
 * Function applyMembershipChangeTo
 *
 * @description
 * Applies one change of a membership to the copy, inside the tenant transaction of its event, by
 * the version of the membership (`Membership.apply`): it locks the stored row, or inserts the
 * membership seen for the first time; two changes of a new membership handled at once both try to
 * insert it, and the second then locks the stored row and applies itself. A version already
 * applied, or older, writes nothing.
 *
 * @param {MembershipRepository} memberships - The repository of the transaction.
 * @param {MembershipChange} change - The change.
 * @returns {Promise<void>} Resolves once applied, or at once when it changes nothing.
 * @throws {MembershipMismatchError} When the change names another organization or account than
 * the stored membership, or a membership id stored under another organization.
 */
export async function applyMembershipChangeTo(
  memberships: MembershipRepository,
  change: MembershipChange,
): Promise<void> {
  const stored: Membership | null = await memberships.lock(change.organizationId, change.memberId);
  if (stored === null && (await memberships.insertIfAbsent(Membership.begin(change)))) {
    return;
  }
  const current: Membership | null =
    stored ?? (await memberships.lock(change.organizationId, change.memberId));
  if (current === null) {
    // The id exists, but row-level security hides it: it belongs to another organization.
    throw new MembershipMismatchError();
  }
  const applied: Membership = current.apply(change);
  if (applied !== current) {
    await memberships.update(applied);
  }
}
