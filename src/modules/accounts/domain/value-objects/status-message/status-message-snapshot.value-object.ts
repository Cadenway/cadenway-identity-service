/**
 * The plain values of a status message ("Message de statut" of Compte › Profil): its pictogram, its
 * trimmed text and the instant it is cleared, `null` for "Jamais". Shared by the stored message,
 * the use case outputs and `user.status-message-changed.v1`.
 */
export interface StatusMessageSnapshot {
  // #region Properties
  /** Pictogram of the message, one of `StatusMessageIcon` of the contract. */
  readonly icon: string;

  /** Text of the message, trimmed, one line of 1 to 80 characters. */
  readonly text: string;

  /** Instant from which the message no longer exists, or `null` when it stays until cleared. */
  readonly clearsAt: Date | null;
  // #endregion
}
