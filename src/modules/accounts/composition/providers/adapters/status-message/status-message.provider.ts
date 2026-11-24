import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { TransactionScope } from '@cadenway/nest-common/database';
import { OutboxRelay } from '@cadenway/nest-messaging/outbox';
import type { FactoryProvider } from '@nestjs/common';

import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { StatusMessageEvents } from '../../../../application/ports/outbound/messaging/status-message/status-message-events.port.js';
import type { StatusMessageUnitOfWork } from '../../../../application/ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { ClearStatusMessage } from '../../../../application/use-cases/commands/status-message/clear-status-message/clear-status-message.use-case.js';
import { SetStatusMessage } from '../../../../application/use-cases/commands/status-message/set-status-message/set-status-message.use-case.js';
import { GetStatusMessage } from '../../../../application/use-cases/queries/status-message/get-status-message/get-status-message.use-case.js';
import { SystemStatusMessageUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/status-message/system-status-message.unit-of-work.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';
import { STATUS_MESSAGE_EVENTS } from '../../../tokens/status-message/status-message-events.token.js';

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
 * Composes the status message operations over the system transaction runner, the outbox relay and
 * the transactional events factory bound to `STATUS_MESSAGE_EVENTS`. The accounts module registers
 * them together with that binding, which needs `user.status-message-changed.v1` in the installed
 * `@cadenway/contracts`.
 */
export const statusMessageProviders: readonly FactoryProvider[] = [
  {
    provide: SystemStatusMessageUnitOfWork,
    inject: [SystemTransactionRunner, OutboxRelay, STATUS_MESSAGE_EVENTS],
    useFactory: (
      runner: SystemTransactionRunner,
      relay: OutboxRelay,
      events: (transaction: TransactionScope) => StatusMessageEvents,
    ): SystemStatusMessageUnitOfWork => new SystemStatusMessageUnitOfWork(runner, relay, events),
  },
  withClock(GetStatusMessage),
  withClock(SetStatusMessage),
  withClock(ClearStatusMessage),
];
