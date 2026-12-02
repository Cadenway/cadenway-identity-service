/** Where the use cases of the module read the time they hand to the domain. */
export interface Clock {
  // #region Methods
  /** Returns the current instant. */
  now(): Date;
  // #endregion
}
