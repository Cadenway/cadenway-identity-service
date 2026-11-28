import type { StatusMessageClearAfter } from './status-message-clear-after.value-object.js';

/**
 * The plain values of a status message ("Message de statut" of Compte › Profil): its pictogram, its
 * trimmed text, the "Effacer après" choice it was saved with and the instant it is cleared, `null`
 * for "Jamais". Shared by the stored message, the use case outputs and
 * `user.status-message-changed.v1`.
 */
export interface StatusMessageSnapshot {
  // #region Properties
  /** Pictogram of the message, one of `StatusMessageIcon` of the contract. */
  readonly icon: string;

  /** Text of the message, trimmed, one line of 1 to 80 UTF-16 code units. */
  readonly text: string;

  /** The "Effacer après" choice the message was saved with. */
  readonly clearAfter: StatusMessageClearAfter;

  /** Instant from which the message no longer exists, `null` exactly for `never`. */
  readonly clearsAt: Date | null;
  // #endregion
}
