import { DomainError } from '../accounts/domain.error.js';

/**
 * A status message saved with a `clearsAt` that is not later than the instant the service handles
 * the request (`422 status-message.clears-at-passed` of
 * `PUT /internal/v1/users/{userId}/status-message`): it would never exist.
 */
export class StatusMessageClearsAtPassedError extends DomainError {
  // #region Constructor
  /** Refuses the message without quoting its instant. */
  public constructor() {
    super('The status message would be cleared before it is saved.');
  }
  // #endregion
}
