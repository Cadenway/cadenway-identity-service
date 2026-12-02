/**
 * Interface CheckOrganizationDeletedInput
 *
 * @description
 * The organization whose final deletion a writer checks; it comes from a verified source (a
 * stored session and the membership proof of its introspection), never from a request body.
 */
export interface CheckOrganizationDeletedInput {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;
  // #endregion
}
