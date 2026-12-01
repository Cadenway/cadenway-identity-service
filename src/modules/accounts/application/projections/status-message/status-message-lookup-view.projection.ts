import type { StatusMessageSnapshot } from '../../../domain/value-objects/status-message/status-message-snapshot.value-object.js';

/**
 * The status message of one known account in a lookup (an item of `StatusMessageLookupResult` of
 * the contract), as `GetStatusMessage` reads it for its owner.
 */
export interface StatusMessageLookupView {
  // #region Properties
  /** The account, lowercase. */
  readonly userId: string;

  /** The message that exists now, or `null` when there is none, it expired or is unreadable. */
  readonly statusMessage: StatusMessageSnapshot | null;

  /** Version of the status message, which an expiry does not move; 0 before the first change. */
  readonly version: number;
  // #endregion
}
