import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import type { StatusMessageEvents } from '../../messaging/status-message/status-message-events.port.js';

/**
 * Account-owned status message operations bound to one system transaction. Each names its account
 * by id; the outbox appends of `StatusMessageEvents` join the same transaction.
 */
export interface StatusMessageStore extends StatusMessageEvents {
  // #region Methods
  /** Locks the account row and reads its status message; `null` for an unknown account. */
  lock(userId: string): Promise<AccountStatusMessage | null>;

  /** Reads the status message of an account without a lock; `null` for an unknown account. */
  find(userId: string): Promise<AccountStatusMessage | null>;

  /**
   * Reads the status messages of several accounts in one statement, without a lock: one per known
   * account, in no particular order; an unknown id has none. Unlike `find`, a stored row that breaks
   * a rule never fails the read: it is restored as unreadable at its stored version, or left out
   * when even its version is unreadable.
   */
  findMany(userIds: readonly string[]): Promise<readonly AccountStatusMessage[]>;

  /**
   * Writes the status message of the locked account with a check on its previous version. Never
   * moves the account version.
   */
  save(previous: AccountStatusMessage, next: AccountStatusMessage): Promise<void>;
  // #endregion
}
