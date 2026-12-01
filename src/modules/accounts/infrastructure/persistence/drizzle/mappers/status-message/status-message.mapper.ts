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
 * The stored message of a row, `null` without one, or `'unreadable'`. A stored message that breaks
 * a rule of the domain (a row written under a laxer rule, or by hand, such as a text of invisible characters
 * only) is read as absent and reported at `warn` each time it is read, with the account id and never the
 * text. Absent rather than refused: a refusal would answer `500` to every read and, since the lock
 * of a save and of a clear restores the same row, would keep its owner from ever replacing it;
 * absent is what the contract can show (`statusMessage: null`), and the next save overwrites it
 * with the next version. It stays apart from an empty row so that a clear removes it, with the
 * next version and its event, rather than leaving it for a release that would read it again.
 */
function storedMessage(row: StatusMessageRow): StatusMessage | null | 'unreadable' {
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
    return 'unreadable';
  }
}

/**
 * Maps the status columns of an account row to its status message. The checks of `users` keep the
 * pictogram, the text and the "Effacer après" choice together, the choice among the known ones and
 * `clears_at` set exactly when it is not `never`; a stored message the domain refuses is restored
 * as unreadable, read as absent (see `storedMessage`).
 *
 * @throws {InvalidStatusMessageError} When the stored version breaks its rule.
 */
export function toAccountStatusMessage(row: StatusMessageRow): AccountStatusMessage {
  const message: StatusMessage | null | 'unreadable' = storedMessage(row);
  return AccountStatusMessage.restore({
    userId: row.id,
    timeZone: row.timeZone,
    message: message === 'unreadable' ? null : message,
    unreadable: message === 'unreadable',
    version: row.statusMessageVersion,
  });
}

/**
 * Maps a row of the member lookup like `toAccountStatusMessage`, but never lets one row fail the
 * others: a row the restore refuses (such as a message stored at version 0) is reported at `warn`
 * with the account id, its version and the broken rule, never the text, and read as an unreadable
 * message at its stored version, so the lookup answers `statusMessage: null` for it; without a
 * readable version (not a nonnegative safe integer) the account is left out (`null`). Only the
 * lookup uses it: the owner's read and the writes keep refusing such a row.
 */
export function toLookedUpStatusMessage(row: StatusMessageRow): AccountStatusMessage | null {
  try {
    return toAccountStatusMessage(row);
  } catch (error: unknown) {
    if (!(error instanceof InvalidStatusMessageError)) throw error;
    logger.warn(
      { userId: row.id, version: row.statusMessageVersion, reason: error.message },
      'stored status message breaks a rule and is left out of the lookup',
    );
    const version: number = row.statusMessageVersion;
    if (!Number.isSafeInteger(version) || version < 0) return null;
    return AccountStatusMessage.restore({
      userId: row.id,
      timeZone: row.timeZone,
      message: null,
      unreadable: true,
      version,
    });
  }
}
