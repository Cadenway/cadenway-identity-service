import type { StatusMessageSnapshot } from '../../value-objects/status-message/status-message-snapshot.value-object.js';

/**
 * An actual change of the current status message of an account, the fact of
 * `user.status-message-changed.v1` in `asyncapi/identity-service.yaml`: a save that replaced or set
 * it, or a clearing that removed it. Its expiry at `clearsAt` is not a change and emits nothing.
 */
export interface StatusMessageChanged {
  // #region Properties
  /** Account that owns the message independently of any organization. */
  readonly userId: string;

  /** Status message generation after this change, the event `version`, apart from the account version. */
  readonly generation: number;

  /** The current message after the change, or `null` once cleared. */
  readonly statusMessage: StatusMessageSnapshot | null;
  // #endregion
}
