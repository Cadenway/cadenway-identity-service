import type { StatusMessageChange } from './status-message-change.value-object.js';
import type { StatusMessageSnapshot } from './status-message-snapshot.value-object.js';

/**
 * The status message of an account after a save: the change, possibly none, and the message the
 * save leaves current, its text trimmed and its `clearsAt` computed.
 */
export interface StatusMessageSave extends StatusMessageChange {
  // #region Properties
  /** The current message after the save, equal to the saved one. */
  readonly saved: StatusMessageSnapshot;
  // #endregion
}
