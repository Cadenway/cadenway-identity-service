/**
 * Interface IssueDesktopHandoffOutput
 *
 * @description
 * The new handoff code, returned once.
 */
export interface IssueDesktopHandoffOutput {
  // #region Properties
  /** The code; never logged. */
  readonly code: string;

  /** When it stops working, 120 seconds after the issue. */
  readonly expiresAt: Date;
  // #endregion
}
