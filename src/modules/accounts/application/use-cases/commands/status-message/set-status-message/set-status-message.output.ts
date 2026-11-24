import type { StatusMessageSnapshot } from '../../../../../domain/value-objects/status-message/status-message-snapshot.value-object.js';

/** The status message of the account once saved (`CurrentStatusMessage` of the contract). */
export interface SetStatusMessageOutput {
  // #region Properties
  /** The stored message, its text trimmed. */
  readonly statusMessage: StatusMessageSnapshot;
  // #endregion
}
