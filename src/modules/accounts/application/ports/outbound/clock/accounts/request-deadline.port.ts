/**
 * The time the caller still grants the current request: the API gateway forwards what is left of
 * its own call deadline (2 seconds at most) in `X-Request-Timeout-Ms`.
 */
export interface RequestDeadline {
  // #region Methods
  /** Milliseconds left, zero or less once exhausted; `undefined` outside any request. */
  remainingMs(): number | undefined;
  // #endregion
}
