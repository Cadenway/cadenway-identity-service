import type { StatusMessageChanged } from '../../../../../domain/events/status-message/status-message-changed.event.js';

/**
 * The events of the status message of an account, appended to the outbox in the system
 * transaction of the use case (`asyncapi/identity-service.yaml`), with `organizationId: null`.
 */
export interface StatusMessageEvents {
  // #region Methods
  /** Appends `user.status-message-changed.v1` for an actual change, in the active transaction. */
  appendChanged(event: StatusMessageChanged): Promise<void>;
  // #endregion
}
