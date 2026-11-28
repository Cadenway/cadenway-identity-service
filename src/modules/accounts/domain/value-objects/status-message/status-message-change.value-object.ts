import type { AccountStatusMessage } from '../../aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageChanged } from '../../events/status-message/status-message-changed.event.js';

/**
 * The status message of an account after a save or a clearing, with its fact. A `null` `changed`
 * means nothing changed: `statusMessage` is the same aggregate and nothing is written or emitted.
 */
export interface StatusMessageChange {
  // #region Properties
  /** The status message of the account after the operation. */
  readonly statusMessage: AccountStatusMessage;

  /** The fact of `user.status-message-changed.v1`, or `null` when nothing changed. */
  readonly changed: StatusMessageChanged | null;
  // #endregion
}
