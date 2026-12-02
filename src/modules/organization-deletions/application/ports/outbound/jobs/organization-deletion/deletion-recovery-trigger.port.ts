/** Starts a run of the recovery of missed deletions now, besides its schedule. */
export interface DeletionRecoveryTrigger {
  // #region Methods
  /** Enqueues one run of the recovery, a system job without payload. */
  trigger(): Promise<void>;
  // #endregion
}
