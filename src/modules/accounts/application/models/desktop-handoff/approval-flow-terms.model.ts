/**
 * Interface ApprovalFlowTerms
 *
 * @description
 * What a company SSO flow that approves a desktop sign-in handoff keeps from its start: the
 * challenge the approval will be for and the handoff epoch of the start.
 */
export interface ApprovalFlowTerms {
  // #region Properties
  /**
   * Property codeChallenge
   *
   * @description
   * The `S256` challenge of the desktop application.
   *
   * @type {string}
   * @readonly
   */
  readonly codeChallenge: string;

  /**
   * Property epoch
   *
   * @description
   * The handoff epoch of the start.
   *
   * @type {number}
   * @readonly
   */
  readonly epoch: number;
  // #endregion
}
