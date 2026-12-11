/**
 * Interface ApproveDesktopHandoffOutput
 *
 * @description
 * The approval, which the issue of one code for its challenge consumes.
 */
export interface ApproveDesktopHandoffOutput {
  // #region Properties
  /** The id the issue names. */
  readonly approvalId: string;

  /** When it ends unused, 5 minutes after the confirmation. */
  readonly expiresAt: Date;
  // #endregion
}
