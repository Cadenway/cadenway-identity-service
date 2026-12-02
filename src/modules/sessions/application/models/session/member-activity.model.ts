/**
 * Interface MemberActivity
 *
 * @description
 * A member activity request of a session ("Member activity" of
 * `openapi/internal/identity-service.yaml`): the membership the session proved it acts through,
 * in the organization the introspection answers, and the account of the session.
 */
export interface MemberActivity {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization of the membership, the one the session acts on.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property memberId
   *
   * @description
   * The membership, as the current membership proof gave it.
   *
   * @type {string}
   * @readonly
   */
  readonly memberId: string;

  /**
   * Property userId
   *
   * @description
   * The account of the session.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;
  // #endregion
}
