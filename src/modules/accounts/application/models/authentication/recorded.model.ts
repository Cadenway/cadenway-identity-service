/**
 * Interface Recorded
 *
 * @description
 * What a `ProofRecorder` recorded, wrapped so that a transaction can return it or a refusal.
 */
export interface Recorded<TResult> {
  // #region Properties
  /** What the recorder returned. */
  readonly recorded: TResult;
  // #endregion
}
