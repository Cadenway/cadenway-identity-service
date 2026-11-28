/** The status message version after a clearing, the `ETag` of its `204`. */
export interface ClearStatusMessageOutput {
  // #region Properties
  /** Version after the clearing: the next one when a message was removed, else the same. */
  readonly version: number;
  // #endregion
}
