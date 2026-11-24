import type { StatusMessageOwner } from '../../../../models/status-message/status-message-owner.model.js';

/** The whole status message the actor saves on its own account, validated by the contract. */
export interface SetStatusMessageInput extends StatusMessageOwner {
  // #region Properties
  /** Pictogram, one of `StatusMessageIcon`. */
  readonly icon: string;

  /** Text as sent, trimmed before it is stored. */
  readonly text: string;

  /** Instant from which the message no longer exists, or `null` for "Jamais". */
  readonly clearsAt: Date | null;
  // #endregion
}
