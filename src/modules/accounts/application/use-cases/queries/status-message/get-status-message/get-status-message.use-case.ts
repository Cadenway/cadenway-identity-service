import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { ownAccountId } from '../../../../services/status-message/status-message-owner.service.js';
import type { GetStatusMessageInput } from './get-status-message.input.js';
import type { GetStatusMessageOutput } from './get-status-message.output.js';

/**
 * Reads the current status message of the actor's own account
 * (`GET /internal/v1/users/{userId}/status-message`): a stored message whose `clearsAt` is at or
 * before now is answered as `null`, with the same version, since only writes move it. Read-only
 * system transaction; appends nothing.
 */
export class GetStatusMessage {
  // #region Constructor
  /** Binds the status message transaction and the service clock. */
  public constructor(
    private readonly work: StatusMessageUnitOfWork,
    private readonly now: () => Date,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Runs the read. The clock is read once the read-only transaction ended, for the answer, so a
   * message whose `clearsAt` passed while it ran is answered as `null`, with the same version.
   *
   * @throws {AccountRefusal} `user-not-found` for another or an unknown account.
   */
  public async execute(input: GetStatusMessageInput): Promise<GetStatusMessageOutput> {
    const userId: string = ownAccountId(input);
    const statusMessage: AccountStatusMessage = await this.work.run(
      async (store) => {
        const found: AccountStatusMessage | null = await store.find(userId);
        if (found === null) throw new AccountRefusal({ reason: 'user-not-found' });
        return found;
      },
      { readOnly: true },
    );
    return {
      statusMessage: statusMessage.currentAt(this.now())?.snapshot ?? null,
      version: statusMessage.version,
    };
  }
  // #endregion
}
