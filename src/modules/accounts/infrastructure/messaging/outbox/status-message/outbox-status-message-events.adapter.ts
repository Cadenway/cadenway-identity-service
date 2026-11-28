import { eventSchemas } from '@cadenway/contracts/events/identity-service';
import type { TransactionScope } from '@cadenway/nest-common/database';
import type { OutboxWriter } from '@cadenway/nest-messaging/outbox';

import type { StatusMessageEvents } from '../../../../application/ports/outbound/messaging/status-message/status-message-events.port.js';
import type { StatusMessageChanged } from '../../../../domain/events/status-message/status-message-changed.event.js';

/**
 * Records `user.status-message-changed.v1` in the system transaction of the change: the account
 * belongs to no organization (`organizationId: null`), the actor is its owner, and the payload
 * carries the whole message after the change, its `clearsAt` as a UTC instant written with `Z`. The
 * writer validates the payload against `eventSchemas` of the installed `@cadenway/contracts` and
 * adds the event id and `occurredAt`.
 */
export class OutboxStatusMessageEvents implements StatusMessageEvents {
  // #region Constructor
  /** Binds the outbox writer and the active system transaction. */
  public constructor(
    private readonly transaction: TransactionScope,
    private readonly outbox: Pick<OutboxWriter, 'append'>,
  ) {}
  // #endregion

  // #region Methods
  /** Appends one actual change, ordered by the status message version. */
  public async appendChanged(event: StatusMessageChanged): Promise<void> {
    const message = event.statusMessage;
    await this.outbox.append(this.transaction, eventSchemas, 'user.status-message-changed.v1', {
      organizationId: null,
      actor: { type: 'user', id: event.userId },
      version: event.version,
      userId: event.userId,
      statusMessage:
        message === null
          ? null
          : {
              icon: message.icon,
              text: message.text,
              clearAfter: message.clearAfter,
              clearsAt: message.clearsAt === null ? null : message.clearsAt.toISOString(),
            },
    });
  }
  // #endregion
}
