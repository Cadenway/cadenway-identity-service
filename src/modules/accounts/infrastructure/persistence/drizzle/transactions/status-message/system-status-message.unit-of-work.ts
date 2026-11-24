import type { SystemTransactionRunner, TransactionScope } from '@cadenway/nest-common/database';
import type { OutboxRelay } from '@cadenway/nest-messaging/outbox';

import type { StatusMessageEvents } from '../../../../../application/ports/outbound/messaging/status-message/status-message-events.port.js';
import type { StatusMessageStore } from '../../../../../application/ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../../application/ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { DrizzleStatusMessageRepository } from '../../repositories/status-message/drizzle-status-message.repository.js';

/**
 * Keeps the status message of an account and its event in one system transaction: the account
 * belongs to no organization and the event carries `organizationId: null`, which the outbox accepts
 * in a system transaction only (see the Decisions of MODULE.md). The events adapter is built for
 * each transaction by `events`, so its appends join it; the relay is woken only after a commit that
 * appended one.
 */
export class SystemStatusMessageUnitOfWork implements StatusMessageUnitOfWork {
  // #region Constructor
  /** Takes the system runner, the relay and the factory of the transactional events adapter. */
  public constructor(
    private readonly runner: SystemTransactionRunner,
    private readonly relay: Pick<OutboxRelay, 'wake'>,
    private readonly events: (transaction: TransactionScope) => StatusMessageEvents,
  ) {}
  // #endregion

  // #region Methods
  /** Runs the operation in a system transaction, read-only when asked. */
  public async run<T>(
    work: (store: StatusMessageStore) => Promise<T>,
    options?: { readonly readOnly: boolean },
  ): Promise<T> {
    const outbox = { appended: false };
    const result: T = await this.runner.run(
      (transaction) => {
        outbox.appended = false;
        const repository = new DrizzleStatusMessageRepository(transaction.db);
        const events: StatusMessageEvents = this.events(transaction);
        return work({
          lock: repository.lock.bind(repository),
          find: repository.find.bind(repository),
          save: repository.save.bind(repository),
          async appendChanged(event) {
            await events.appendChanged(event);
            outbox.appended = true;
          },
        });
      },
      { readOnly: options?.readOnly ?? false },
    );
    if (outbox.appended) this.relay.wake();
    return result;
  }
  // #endregion
}
