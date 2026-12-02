import { eventSchemas } from '@cadenway/contracts/events/identity-service';
import type { UserSignInProviderLinkedV1 } from '@cadenway/contracts/events/identity-service';
import type { TransactionScope } from '@cadenway/nest-common/database';
import type { OutboxWriter } from '@cadenway/nest-messaging/outbox';

import type { SignInProviderChange } from '../../../../application/models/federated-sign-in/sign-in-provider-change.model.js';
import type { ClientDescription } from '../../../../application/models/sessions/client-description.model.js';
import type { SignInProviderEvents } from '../../../../application/ports/outbound/messaging/federation/sign-in-provider-events.port.js';
import type { User } from '../../../../domain/aggregates/account/user.aggregate.js';

/**
 * `SignInProviderEvents` on the outbox of `@cadenway/nest-messaging`, in the system transaction of
 * the change: the payloads are validated with `@cadenway/contracts/events/identity-service` and
 * PostgreSQL assigns the id and instant. They carry what the security e-mail shows, never a
 * provider token, code or subject.
 */
export class OutboxSignInProviderEvents implements SignInProviderEvents {
  // #region Constructor
  /** Binds the events to a transaction; `onAppend` lets the unit of work wake the relay. */
  public constructor(
    private readonly transaction: TransactionScope,
    private readonly outbox: OutboxWriter,
    private readonly onAppend: () => void,
  ) {}
  // #endregion

  // #region Methods
  /** Appends `user.sign-in-provider-linked.v1`, actor the user. */
  public async linked(
    user: User,
    change: SignInProviderChange,
    client: ClientDescription,
  ): Promise<void> {
    await this.outbox.append(
      this.transaction,
      eventSchemas,
      'user.sign-in-provider-linked.v1',
      this.payload(user, change, client),
    );
    this.onAppend();
  }

  /** Appends `user.sign-in-provider-unlinked.v1`, actor the user. */
  public async unlinked(
    user: User,
    change: SignInProviderChange,
    client: ClientDescription,
  ): Promise<void> {
    await this.outbox.append(
      this.transaction,
      eventSchemas,
      'user.sign-in-provider-unlinked.v1',
      this.payload(user, change, client),
    );
    this.onAppend();
  }

  /** The members both events share. */
  private payload(
    user: User,
    change: SignInProviderChange,
    client: ClientDescription,
  ): Omit<UserSignInProviderLinkedV1, 'id' | 'occurredAt'> {
    return {
      organizationId: null,
      actor: { type: 'user', id: user.id },
      version: user.version,
      userId: user.id,
      provider: change.provider,
      accountLabel: change.accountLabel,
      client: { device: { ...client.device }, ipAddress: client.ipAddress },
      recipient: { email: user.email.value, name: user.name },
      language: user.language,
      timeZone: user.timeZone,
    };
  }
  // #endregion
}
