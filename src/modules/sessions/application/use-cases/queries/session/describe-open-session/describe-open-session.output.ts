/**
 * Interface DescribeOpenSessionOutput
 *
 * @description
 * What a new session opened from an open session takes from it: its current organization and
 * membership, and the SAML source membership and link it is bound to.
 */
export interface DescribeOpenSessionOutput {
  // #region Properties
  /**
   * Property membership
   *
   * @description
   * The membership the session acts through, `null` when it acts on no organization.
   *
   * @type {{ readonly organizationId: string; readonly memberId: string } | null}
   * @readonly
   */
  readonly membership: { readonly organizationId: string; readonly memberId: string } | null;

  /**
   * Property samlMembership
   *
   * @description
   * The source membership of a session opened by a SAML sign-in, `null` otherwise.
   *
   * @type {{ readonly organizationId: string; readonly memberId: string } | null}
   * @readonly
   */
  readonly samlMembership: { readonly organizationId: string; readonly memberId: string } | null;

  /**
   * Property samlLinkId
   *
   * @description
   * The SAML link of that sign-in, `null` without one.
   *
   * @type {string | null}
   * @readonly
   */
  readonly samlLinkId: string | null;
  // #endregion
}
