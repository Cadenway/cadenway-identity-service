import type { StatusMessageOwner } from '../../../../models/status-message/status-message-owner.model.js';

/** The verified actor clearing the status message of its own account. */
export interface ClearStatusMessageInput extends StatusMessageOwner {
  // #region Properties
  /**
   * The decimal status message version of `If-Match`, as written in the header, or `undefined`
   * without one (last write wins). It is compared as a string, so any well-formed one is accepted.
   */
  readonly expectedVersion?: string;
  // #endregion
}
