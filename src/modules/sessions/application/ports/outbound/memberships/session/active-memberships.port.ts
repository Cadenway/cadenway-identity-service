import type { ActiveMembership } from '../../../../models/session/active-membership.model.js';
import type { UserMembership } from '../../../../models/session/user-membership.model.js';

/**
 * Interface ActiveMemberships
 *
 * @description
 * The copy of the memberships, which the memberships module owns. Called inside a unit of work of
 * this module, it joins its system transaction.
 */
export interface ActiveMemberships {
  // #region Methods
  /**
   * Method find
   *
   * @description
   * The active membership of an account in an organization.
   *
   * @param {string} organizationId - The organization.
   * @param {string} userId - The account.
   * @returns {Promise<ActiveMembership | null>} The membership, or `null` when the account is not a
   * member there, or not yet known as one.
   */
  find(organizationId: string, userId: string): Promise<ActiveMembership | null>;

  /**
   * Method listOfUser
   *
   * @description
   * The active memberships of an account, one per organization.
   *
   * @param {string} userId - The account.
   * @returns {Promise<readonly UserMembership[]>} Its memberships, ordered by organization.
   */
  listOfUser(userId: string): Promise<readonly UserMembership[]>;

  /**
   * Method isOrganizationDeleted
   *
   * @description
   * Whether an organization was deleted for good (its tombstone in the copy of the memberships),
   * read under the shared lock of the organization that the record of the tombstone takes
   * exclusively. The lock is held until the joined transaction ends, so a write of data of the
   * organization committed before the tombstone is erased by the final erasure, and one after it
   * reads the tombstone.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} `true` once it is deleted for good.
   */
  isOrganizationDeleted(organizationId: string): Promise<boolean>;
  // #endregion
}
