/** The attempts of a clearance of session contexts still pending. */
export interface ClearanceAttempts {
  // #region Properties
  /** How many times the recovery enqueued it again. */
  readonly attempts: number;

  /** When the recovery may enqueue it again if it has not finished by then. */
  readonly nextAttemptAt: Date;
  // #endregion
}
