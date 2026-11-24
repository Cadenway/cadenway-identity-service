import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageChange } from '../../../../../domain/value-objects/status-message/status-message-change.value-object.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { lockStatusMessageOwner } from '../../../../services/status-message/status-message-owner.service.js';
import type { ClearStatusMessageInput } from './clear-status-message.input.js';

/**
 * Clears the status message of the actor's own account
 * (`DELETE /internal/v1/users/{userId}/status-message`, `204` either way). One system transaction
 * locks the account row and, when a current (unexpired) message exists, writes the cleared columns
 * with the next generation and appends `user.status-message-changed.v1` together; without one it
 * writes and appends nothing. The account version never moves.
 */
export class ClearStatusMessage {
  // #region Constructor
  /** Binds the status message transaction and the service clock. */
  public constructor(
    private readonly work: StatusMessageUnitOfWork,
    private readonly now: () => Date,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Runs the clearing, with the clock read once when the request is handled.
   *
   * @throws {AccountRefusal} `user-not-found` for another or an unknown account.
   */
  public execute(input: ClearStatusMessageInput): Promise<void> {
    const now: Date = this.now();
    return this.work.run(async (store) => {
      const current: AccountStatusMessage = await lockStatusMessageOwner(store, input);
      const change: StatusMessageChange = current.clear(now);
      if (change.changed !== null) {
        await store.save(current, change.statusMessage);
        await store.appendChanged(change.changed);
      }
    });
  }
  // #endregion
}
