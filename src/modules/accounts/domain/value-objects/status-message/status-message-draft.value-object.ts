import type { StatusMessageClearAfter } from './status-message-clear-after.value-object.js';

/**
 * A status message as the dialog saves it ("Enregistrer", `StatusMessageInput` of the contract):
 * the whole message, before its text is trimmed and its `clearsAt` computed.
 */
export interface StatusMessageDraft {
  // #region Properties
  /** Pictogram, one of `StatusMessageIcon`. */
  readonly icon: string;

  /** Text as sent, trimmed before it is stored. */
  readonly text: string;

  /** The "Effacer après" choice, from which the service computes `clearsAt`. */
  readonly clearAfter: StatusMessageClearAfter;
  // #endregion
}
