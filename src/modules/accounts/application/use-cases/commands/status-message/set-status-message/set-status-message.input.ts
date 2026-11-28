import type { StatusMessageClearAfter } from '../../../../../domain/value-objects/status-message/status-message-clear-after.value-object.js';
import type { StatusMessageOwner } from '../../../../models/status-message/status-message-owner.model.js';

/** The whole status message the actor saves on its own account, validated by the contract. */
export interface SetStatusMessageInput extends StatusMessageOwner {
  // #region Properties
  /** Pictogram, one of `StatusMessageIcon`. */
  readonly icon: string;

  /** Text as sent, trimmed before it is stored. */
  readonly text: string;

  /** The "Effacer après" choice, from which the service computes `clearsAt`. */
  readonly clearAfter: StatusMessageClearAfter;

  /**
   * The decimal status message version of `If-Match`, as written in the header, or `undefined`
   * without one (last write wins). It is compared as a string, so any well-formed one is accepted.
   */
  readonly expectedVersion?: string;
  // #endregion
}
