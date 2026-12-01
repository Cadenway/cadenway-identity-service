import type { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';

import type { StatusMessageStore } from '../../../../../application/ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../../application/ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { OutboxStatusMessageEvents } from '../../../../messaging/outbox/status-message/outbox-status-message-events.adapter.js';
import { DrizzleStatusMessageRepository } from '../../repositories/status-message/drizzle-status-message.repository.js';

/**
 * Keeps the status message of an account and its event in one system transaction: the account
 * belongs to no organization and the event carries `organizationId: null`, which the outbox accepts
 * in a system transaction only (see the Decisions of MODULE.md). The relay is woken only after a
 * commit that appended one.
 */
export class SystemStatusMessageUnitOfWork implements StatusMessageUnitOfWork {
  // #region Constructor
  /** Takes the system runner, the outbox writer and the relay of Identity. */
  public constructor(
    private readonly runner: SystemTransactionRunner,
    private readonly outbox: Pick<OutboxWriter, 'append'>,
    private readonly relay: Pick<OutboxRelay, 'wake'>,
  ) {}
  // #endregion

  // #region Methods
  /** Runs the operation in a system transaction, read-only when asked. */
  public async run<T>(
    work: (store: StatusMessageStore) => Promise<T>,
    options?: { readonly readOnly: boolean },
  ): Promise<T> {
    const outboxState = { appended: false };
    const result: T = await this.runner.run(
      (transaction) => {
        outboxState.appended = false;
        const repository = new DrizzleStatusMessageRepository(transaction.db);
        const events = new OutboxStatusMessageEvents(transaction, this.outbox);
        return work({
          lock: repository.lock.bind(repository),
          find: repository.find.bind(repository),
          findMany: repository.findMany.bind(repository),
          save: repository.save.bind(repository),
          async appendChanged(event) {
            await events.appendChanged(event);
            outboxState.appended = true;
          },
        });
      },
      { readOnly: options?.readOnly ?? false },
    );
    if (outboxState.appended) this.relay.wake();
    return result;
  }
  // #endregion
}
