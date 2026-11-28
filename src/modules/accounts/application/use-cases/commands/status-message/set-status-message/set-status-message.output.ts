import type { StatusMessageSnapshot } from '../../../../../domain/value-objects/status-message/status-message-snapshot.value-object.js';

/** The status message of the account once saved (`CurrentStatusMessage` of the contract). */
export interface SetStatusMessageOutput {
  // #region Properties
  /** The stored message, its text trimmed and its `clearsAt` computed. */
  readonly statusMessage: StatusMessageSnapshot;

  /** Version of the status message after the save, the same one for a save that changed nothing. */
  readonly version: number;
  // #endregion
}
