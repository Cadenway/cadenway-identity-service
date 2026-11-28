import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageSave } from '../../../../../domain/value-objects/status-message/status-message-save.value-object.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { lockStatusMessageOwner } from '../../../../services/status-message/status-message-owner.service.js';
import type { SetStatusMessageInput } from './set-status-message.input.js';
import type { SetStatusMessageOutput } from './set-status-message.output.js';

/**
 * Saves the status message of the actor's own account
 * (`PUT /internal/v1/users/{userId}/status-message`). One system transaction locks the account row,
 * checks `If-Match` against the status message version first, computes `clearsAt` from
 * `clearAfter` with the service clock and the time zone of the profile, compares with the current
 * message and, for an actual change only, writes the status columns with the next version and
 * appends `user.status-message-changed.v1` together. A save equal to the current message writes and
 * appends nothing and answers the same version. The account version never moves.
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
   * Runs the save, with the clock read once when the request is handled.
   *
   * @throws {AccountRefusal} `user-not-found` for another or an unknown account; `version-mismatch`
   * when `expectedVersion` is not the current version, before anything is written.
   */
  public execute(input: SetStatusMessageInput): Promise<SetStatusMessageOutput> {
    const now: Date = this.now();
    return this.work.run(async (store) => {
      const current: AccountStatusMessage = await lockStatusMessageOwner(
        store,
        input,
        input.expectedVersion,
      );
      const save: StatusMessageSave = current.set(
        { icon: input.icon, text: input.text, clearAfter: input.clearAfter },
        now,
      );
      if (save.changed !== null) {
        await store.save(current, save.statusMessage);
        await store.appendChanged(save.changed);
      }
      return { statusMessage: save.saved, version: save.statusMessage.version };
    });
  }
  // #endregion
}
