import type { StatusMessageOwner } from '../../../../models/status-message/status-message-owner.model.js';

/** The verified actor clearing the status message of its own account. */
export interface ClearStatusMessageInput extends StatusMessageOwner {
  // #region Properties
  /** The status message version of `If-Match`, or `undefined` without one (last write wins). */
  readonly expectedVersion?: number;
  // #endregion
}
