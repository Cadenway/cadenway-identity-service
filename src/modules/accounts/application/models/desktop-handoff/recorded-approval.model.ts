/**
 * Interface RecordedApproval
 *
 * @description
 * A desktop sign-in handoff approval as its confirmation recorded it, which the issue of one code
 * for its challenge consumes.
 */
export interface RecordedApproval {
  // #region Properties
  /**
   * Property approvalId
   *
   * @description
   * The id the issue names.
   *
   * @type {string}
   * @readonly
   */
  readonly approvalId: string;

  /**
   * Property expiresAt
   *
   * @description
   * When it ends unused, 5 minutes after the confirmation.
   *
   * @type {Date}
   * @readonly
   */
  readonly expiresAt: Date;
  // #endregion
}
