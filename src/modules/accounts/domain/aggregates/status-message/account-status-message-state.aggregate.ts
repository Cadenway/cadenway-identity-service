import type { StatusMessage } from '../../value-objects/status-message/status-message.value-object.js';

/** Everything the status message of an account holds, as the repository loads it. */
export interface AccountStatusMessageState {
  // #region Properties
  /** Account that owns the message. */
  readonly userId: string;

  /** The stored message, which may have expired since, or `null`. */
  readonly message: StatusMessage | null;

  /** Count of the actual changes of the message, 0 before the first one. */
  readonly generation: number;
  // #endregion
}
