import type { AccountStatusMessage } from '../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { AccountRefusal } from '../../models/authentication/account-refusal.model.js';
import type { StatusMessageOwner } from '../../models/status-message/status-message-owner.model.js';
import type { StatusMessageStore } from '../../ports/outbound/transactions/status-message/status-message-store.port.js';

/**
 * Checks that the actor names its own account, before any read or lock: another id answers
 * `user.not-found`, like an unknown one.
 *
 * @throws {AccountRefusal} `user-not-found` for another account.
 */
export function ownAccountId(input: StatusMessageOwner): string {
  const userId: string = input.userId.toLowerCase();
  if (input.actorUserId.toLowerCase() !== userId) {
    throw new AccountRefusal({ reason: 'user-not-found' });
  }
  return userId;
}

/**
 * Locks the actor's own account and reads its status message before a write, then checks the
 * `If-Match` version against the stored one before anything else: an expiry does not move it, so
 * a version read before the expiry still matches. The version is compared as its decimal string,
 * without a conversion to a number, so a well-formed version beyond the safe integers is simply
 * another version.
 *
 * @throws {AccountRefusal} `user-not-found` for another or an unknown account; `version-mismatch`
 * with the stored version when `expectedVersion` is another one.
 */
export async function lockStatusMessageOwner(
  store: StatusMessageStore,
  input: StatusMessageOwner,
  expectedVersion: string | undefined,
): Promise<AccountStatusMessage> {
  const statusMessage: AccountStatusMessage | null = await store.lock(ownAccountId(input));
  if (statusMessage === null) throw new AccountRefusal({ reason: 'user-not-found' });
  if (expectedVersion !== undefined && expectedVersion !== String(statusMessage.version)) {
    throw new AccountRefusal({ reason: 'version-mismatch', version: statusMessage.version });
  }
  return statusMessage;
}
