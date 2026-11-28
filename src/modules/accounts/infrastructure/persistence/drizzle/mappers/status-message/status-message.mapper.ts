import { Logger } from '@nestjs/common';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { InvalidStatusMessageError } from '../../../../../domain/errors/status-message/invalid-status-message.error.js';
import { isStatusMessageClearAfter } from '../../../../../domain/value-objects/status-message/status-message-clear-after.value-object.js';
import type { StatusMessageClearAfter } from '../../../../../domain/value-objects/status-message/status-message-clear-after.value-object.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import type users from '../../schemas/accounts/user.schema.js';

/** The columns of `users` a status message is restored from. */
type StatusMessageRow = Pick<
  typeof users.$inferSelect,
  | 'id'
  | 'timeZone'
  | 'statusMessageIcon'
  | 'statusMessageText'
  | 'statusMessageClearAfter'
  | 'statusMessageClearsAt'
  | 'statusMessageVersion'
>;

/** Where a stored message that breaks a rule of the domain is reported. */
const logger: Logger = new Logger('StatusMessageMapper');

/** The "Effacer après" choice of a stored message, which the check of `users` keeps known. */
function storedClearAfter(value: string): StatusMessageClearAfter {
  if (!isStatusMessageClearAfter(value)) throw new InvalidStatusMessageError('clearAfter');
  return value;
}

/**
 * The stored message of a row, or `null` without one. A stored message that breaks a rule of the
 * domain (a row written under a laxer rule, or by hand, such as a text of invisible characters
 * only) is read as absent and reported at `warn` each time it is read, with the account id and never the
 * text. Absent rather than refused: a refusal would answer `500` to every read and, since the lock
 * of a save and of a clear restores the same row, would keep its owner from ever replacing it;
 * absent is what the contract can show (`statusMessage: null`), and the next save overwrites it
 * with the next version, while a clear finds nothing to remove and leaves it unread.
 */
function storedMessage(row: StatusMessageRow): StatusMessage | null {
  const { statusMessageIcon: icon, statusMessageText: text } = row;
  const clearAfter: string | null = row.statusMessageClearAfter;
  if (icon === null || text === null || clearAfter === null) return null;
  try {
    return StatusMessage.of({
      icon,
      text,
      clearAfter: storedClearAfter(clearAfter),
      clearsAt: row.statusMessageClearsAt,
    });
  } catch (error: unknown) {
    if (!(error instanceof InvalidStatusMessageError)) throw error;
    logger.warn(
      { userId: row.id, version: row.statusMessageVersion, reason: error.message },
      'stored status message breaks a rule and is read as absent',
    );
    return null;
  }
}

/**
 * Maps the status columns of an account row to its status message. The checks of `users` keep the
 * pictogram, the text and the "Effacer après" choice together, the choice among the known ones and
 * `clears_at` set exactly when it is not `never`; a stored message the domain refuses is read as
 * absent (see `storedMessage`).
 *
 * @throws {InvalidStatusMessageError} When the stored version breaks its rule.
 */
export function toAccountStatusMessage(row: StatusMessageRow): AccountStatusMessage {
  return AccountStatusMessage.restore({
    userId: row.id,
    timeZone: row.timeZone,
    message: storedMessage(row),
    version: row.statusMessageVersion,
  });
}
