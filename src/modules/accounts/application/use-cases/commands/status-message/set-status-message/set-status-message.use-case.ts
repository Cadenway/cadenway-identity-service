import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageChange } from '../../../../../domain/value-objects/status-message/status-message-change.value-object.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { lockStatusMessageOwner } from '../../../../services/status-message/status-message-owner.service.js';
import type { SetStatusMessageInput } from './set-status-message.input.js';
import type { SetStatusMessageOutput } from './set-status-message.output.js';

/**
 * Saves the status message of the actor's own account
 * (`PUT /internal/v1/users/{userId}/status-message`). One system transaction locks the account row,
 * compares with the current message at the service clock, and, for an actual change only, writes
 * the status columns with the next generation and appends `user.status-message-changed.v1`
 * together. A save equal to the current message writes and appends nothing. The account version
 * (`ETag` of the account) never moves. Last write wins: no `If-Match`.
 */
export class SetStatusMessage {
  // #region Constructor
  /** Binds the status message transaction and the service clock. */
  public constructor(
    private readonly work: StatusMessageUnitOfWork,
    private readonly now: () => Date,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Runs the save, with the clock read once when the request is handled. The account is checked
   * first, then `clearsAt`.
   *
   * @throws {AccountRefusal} `user-not-found` for another or an unknown account.
   * @throws {StatusMessageClearsAtPassedError} When `clearsAt` is not later than now
   * (`status-message.clears-at-passed`, recognized by `statusMessageRefusalOf`).
   */
  public execute(input: SetStatusMessageInput): Promise<SetStatusMessageOutput> {
    const now: Date = this.now();
    return this.work.run(async (store) => {
      const current: AccountStatusMessage = await lockStatusMessageOwner(store, input);
      const message: StatusMessage = StatusMessage.of({
        icon: input.icon,
        text: input.text,
        clearsAt: input.clearsAt,
      });
      const change: StatusMessageChange = current.set(message, now);
      if (change.changed !== null) {
        await store.save(current, change.statusMessage);
        await store.appendChanged(change.changed);
      }
      return { statusMessage: message.snapshot };
    });
  }
  // #endregion
}
