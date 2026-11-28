import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageChange } from '../../../../../domain/value-objects/status-message/status-message-change.value-object.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { lockStatusMessageOwner } from '../../../../services/status-message/status-message-owner.service.js';
import type { ClearStatusMessageInput } from './clear-status-message.input.js';
import type { ClearStatusMessageOutput } from './clear-status-message.output.js';

/**
 * Clears the status message of the actor's own account
 * (`DELETE /internal/v1/users/{userId}/status-message`, `204` either way). One system transaction
 * locks the account row, checks `If-Match` against the status message version first and, when a
 * current (unexpired) message exists, writes the cleared columns with the next version and appends
 * `user.status-message-changed.v1` with `statusMessage: null` together; without one it writes and
 * appends nothing and the version stays. The account version never moves.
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
   * Runs the clearing. The clock is read once per transaction attempt, after the account row is
   * locked and `If-Match` checked: a clearing that waited for the lock past the expiry of the
   * message removes nothing and emits nothing.
   *
   * @throws {AccountRefusal} `user-not-found` for another or an unknown account; `version-mismatch`
   * when `expectedVersion` is not the current version, before anything is written.
   */
  public execute(input: ClearStatusMessageInput): Promise<ClearStatusMessageOutput> {
    return this.work.run(async (store) => {
      const current: AccountStatusMessage = await lockStatusMessageOwner(
        store,
        input,
        input.expectedVersion,
      );
      const change: StatusMessageChange = current.clear(this.now());
      if (change.changed !== null) {
        await store.save(current, change.statusMessage);
        await store.appendChanged(change.changed);
      }
      return { version: change.statusMessage.version };
    });
  }
  // #endregion
}
