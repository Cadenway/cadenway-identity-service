import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { InvalidStatusMessageError } from '../../../../../domain/errors/status-message/invalid-status-message.error.js';
import { isStatusMessageClearAfter } from '../../../../../domain/value-objects/status-message/status-message-clear-after.value-object.js';
import type { StatusMessageClearAfter } from '../../../../../domain/value-objects/status-message/status-message-clear-after.value-object.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import type users from '../../schemas/accounts/user.schema.js';

/** The "Effacer après" choice of a stored message, which the check of `users` keeps known. */
function storedClearAfter(value: string): StatusMessageClearAfter {
  if (!isStatusMessageClearAfter(value)) throw new InvalidStatusMessageError('clearAfter');
  return value;
}

/**
 * Maps the status columns of an account row to its status message. The checks of `users` keep the
 * pictogram, the text and the "Effacer après" choice together, the choice among the known ones and
 * `clears_at` set exactly when it is not `never`.
 *
 * @throws {InvalidStatusMessageError} When a stored member breaks its rule.
 */
export function toAccountStatusMessage(
  row: Pick<
    typeof users.$inferSelect,
    | 'id'
    | 'timeZone'
    | 'statusMessageIcon'
    | 'statusMessageText'
    | 'statusMessageClearAfter'
    | 'statusMessageClearsAt'
    | 'statusMessageVersion'
  >,
): AccountStatusMessage {
  const { statusMessageIcon: icon, statusMessageText: text } = row;
  const clearAfter: string | null = row.statusMessageClearAfter;
  return AccountStatusMessage.restore({
    userId: row.id,
    timeZone: row.timeZone,
    message:
      icon === null || text === null || clearAfter === null
        ? null
        : StatusMessage.of({
            icon,
            text,
            clearAfter: storedClearAfter(clearAfter),
            clearsAt: row.statusMessageClearsAt,
          }),
    version: row.statusMessageVersion,
  });
}
