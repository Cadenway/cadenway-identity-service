import type { StatusMessageSnapshot } from '../../../../../domain/value-objects/status-message/status-message-snapshot.value-object.js';

/** The current status message of the account (`CurrentStatusMessage` of the contract). */
export interface GetStatusMessageOutput {
  // #region Properties
  /** The message that exists now, or `null` when there is none or it expired. */
  readonly statusMessage: StatusMessageSnapshot | null;
  // #endregion
}
