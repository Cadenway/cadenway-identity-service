import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, inArray, sql } from 'drizzle-orm';

import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import {
  toAccountStatusMessage,
  toLookedUpStatusMessage,
} from '../../mappers/status-message/status-message.mapper.js';
import users from '../../schemas/accounts/user.schema.js';

/** The columns of `users` read for a status message, by the primary key. */
const statusColumns = {
  id: users.id,
  timeZone: users.timeZone,
  statusMessageIcon: users.statusMessageIcon,
  statusMessageText: users.statusMessageText,
  statusMessageClearAfter: users.statusMessageClearAfter,
  statusMessageClearsAt: users.statusMessageClearsAt,
  statusMessageVersion: users.statusMessageVersion,
};

/**
 * The status message of an account, in the status columns of `users`, through the caller's system
 * transaction. Every statement names its account by id (primary key); none touches `version`.
 */
export class DrizzleStatusMessageRepository {
  // #region Constructor
  /** Binds every statement to the transaction that also holds the outbox append. */
  public constructor(private readonly db: TransactionDatabase) {}
  // #endregion

  // #region Methods
  /** Locks the account row (`for update`, like every account write) and reads its status message. */
  public async lock(userId: string): Promise<AccountStatusMessage | null> {
    const rows = await this.db
      .select(statusColumns)
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for('update');
    return rows[0] === undefined ? null : toAccountStatusMessage(rows[0]);
  }

  /** Reads the status message of an account without a lock. */
  public async find(userId: string): Promise<AccountStatusMessage | null> {
    const rows = await this.db
      .select(statusColumns)
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return rows[0] === undefined ? null : toAccountStatusMessage(rows[0]);
  }

  /**
   * Reads the status messages of several accounts in one statement on the primary key, without a
   * lock or an order; an empty list reads nothing. A row the restore refuses does not fail the
   * others: it is read as unreadable at its stored version, or left out without a readable one
   * (see `toLookedUpStatusMessage`).
   */
  public async findMany(userIds: readonly string[]): Promise<readonly AccountStatusMessage[]> {
    if (userIds.length === 0) return [];
    const rows = await this.db
      .select(statusColumns)
      .from(users)
      .where(inArray(users.id, [...userIds]));
    return rows
      .map(toLookedUpStatusMessage)
      .filter((statusMessage): statusMessage is AccountStatusMessage => statusMessage !== null);
  }

  /**
   * Writes the status columns and `updated_at` of the locked account, fenced on its previous status
   * message version; `version` stays as it is.
   *
   * @throws {Error} When the account or its status message version changed since it was locked.
   */
  public async save(previous: AccountStatusMessage, next: AccountStatusMessage): Promise<void> {
    if (previous.userId !== next.userId) throw new Error('The status message account changed.');
    const message: StatusMessage | null = next.stored;
    const rows = await this.db
      .update(users)
      .set({
        statusMessageIcon: message?.icon ?? null,
        statusMessageText: message?.text ?? null,
        statusMessageClearAfter: message?.clearAfter ?? null,
        statusMessageClearsAt: message?.clearsAt ?? null,
        statusMessageVersion: next.version,
        updatedAt: sql`now()`,
      })
      .where(and(eq(users.id, previous.userId), eq(users.statusMessageVersion, previous.version)))
      .returning({ id: users.id });
    if (rows.length !== 1) throw new Error('The status message changed since it was locked.');
  }
  // #endregion
}
