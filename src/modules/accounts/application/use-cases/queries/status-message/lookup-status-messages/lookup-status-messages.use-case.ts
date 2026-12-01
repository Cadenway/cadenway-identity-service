import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import type { LookupStatusMessagesInput } from './lookup-status-messages.input.js';
import type { LookupStatusMessagesOutput } from './lookup-status-messages.output.js';

/**
 * Reads the status messages of the members the gateway lists
 * (`POST /internal/v1/status-messages/lookup`), each as `GetStatusMessage` reads it for its owner:
 * a stored message whose `clearsAt` is at or before now, or that is unreadable, is answered as
 * `null`, with the same version.
 *
 * Trust boundary: this service does not decide who may see these messages and does not check the
 * accounts against its copy of the memberships; the gateway passes only the accounts of an
 * organization-service answer for the verified actor and organization of the request. The
 * organization of the request is therefore not an input here.
 *
 * Repeated and case-equivalent ids give one item; an unknown or deleted account is omitted. All
 * accounts are read in one statement, without a lock, in a read-only system transaction; an empty
 * list opens none. Appends nothing.
 */
export class LookupStatusMessages {
  // #region Constructor
  /** Binds the status message transaction and the service clock. */
  public constructor(
    private readonly work: StatusMessageUnitOfWork,
    private readonly now: () => Date,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Runs the read. The clock is read once, after the read-only transaction ended, and applies to
   * every item, so a message whose `clearsAt` passed while it ran is answered as `null`.
   */
  public async execute(input: LookupStatusMessagesInput): Promise<LookupStatusMessagesOutput> {
    const userIds: readonly string[] = [
      ...new Set(input.userIds.map((userId: string): string => userId.toLowerCase())),
    ];
    if (userIds.length === 0) return { items: [] };
    const statusMessages: readonly AccountStatusMessage[] = await this.work.run(
      (store) => store.findMany(userIds),
      { readOnly: true },
    );
    const now: Date = this.now();
    return {
      items: statusMessages.map((statusMessage: AccountStatusMessage) => ({
        userId: statusMessage.userId,
        statusMessage: statusMessage.currentAt(now)?.snapshot ?? null,
        version: statusMessage.version,
      })),
    };
  }
  // #endregion
}
