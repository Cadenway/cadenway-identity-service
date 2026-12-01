import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import type { FactoryProvider } from '@nestjs/common';

import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { StatusMessageUnitOfWork } from '../../../../application/ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { ClearStatusMessage } from '../../../../application/use-cases/commands/status-message/clear-status-message/clear-status-message.use-case.js';
import { SetStatusMessage } from '../../../../application/use-cases/commands/status-message/set-status-message/set-status-message.use-case.js';
import { GetStatusMessage } from '../../../../application/use-cases/queries/status-message/get-status-message/get-status-message.use-case.js';
import { LookupStatusMessages } from '../../../../application/use-cases/queries/status-message/lookup-status-messages/lookup-status-messages.use-case.js';
import { SystemStatusMessageUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/status-message/system-status-message.unit-of-work.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';

/** Builds a status message use case from its unit of work and the accounts clock. */
function withClock<T extends object>(
  operation: new (work: StatusMessageUnitOfWork, now: () => Date) => T,
): FactoryProvider<T> {
  return {
    provide: operation,
    inject: [SystemStatusMessageUnitOfWork, CLOCK],
    useFactory: (work: StatusMessageUnitOfWork, clock: Clock): T =>
      new operation(work, () => clock.now()),
  };
}

/**
 * Composes the status message operations over the system transaction runner, the outbox writer of
 * `user.status-message-changed.v1` and the relay.
 */
export const statusMessageProviders: readonly FactoryProvider[] = [
  {
    provide: SystemStatusMessageUnitOfWork,
    inject: [SystemTransactionRunner, OutboxWriter, OutboxRelay],
    useFactory: (
      runner: SystemTransactionRunner,
      outbox: OutboxWriter,
      relay: OutboxRelay,
    ): SystemStatusMessageUnitOfWork => new SystemStatusMessageUnitOfWork(runner, outbox, relay),
  },
  withClock(GetStatusMessage),
  withClock(LookupStatusMessages),
  withClock(SetStatusMessage),
  withClock(ClearStatusMessage),
];
