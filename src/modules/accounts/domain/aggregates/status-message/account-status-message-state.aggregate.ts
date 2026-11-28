import type { StatusMessage } from '../../value-objects/status-message/status-message.value-object.js';

/** Everything the status message of an account holds, as the repository loads it. */
export interface AccountStatusMessageState {
  // #region Properties
  /** Account that owns the message. */
  readonly userId: string;

  /** IANA time zone of the profile, the one of `today`. */
  readonly timeZone: string;

  /** The stored message, which may have expired since, or `null`. */
  readonly message: StatusMessage | null;

  /**
   * Whether the row stores a message that breaks a rule of the domain, so `message` is `null` but
   * the columns are not empty; `false` when left out.
   */
  readonly unreadable?: boolean;

  /** Version of the status message: its count of actual changes, 0 before the first one. */
  readonly version: number;
  // #endregion
}
