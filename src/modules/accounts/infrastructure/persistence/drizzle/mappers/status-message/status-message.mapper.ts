import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import type users from '../../schemas/accounts/user.schema.js';

/**
 * Maps the status columns of an account row to its status message. The checks of `users` keep the
 * pictogram and the text together.
 */
export function toAccountStatusMessage(
  row: Pick<
    typeof users.$inferSelect,
    | 'id'
    | 'statusMessageIcon'
    | 'statusMessageText'
    | 'statusMessageClearsAt'
    | 'statusMessageGeneration'
  >,
): AccountStatusMessage {
  return AccountStatusMessage.restore({
    userId: row.id,
    message:
      row.statusMessageIcon === null || row.statusMessageText === null
        ? null
        : StatusMessage.of({
            icon: row.statusMessageIcon,
            text: row.statusMessageText,
            clearsAt: row.statusMessageClearsAt,
          }),
    generation: row.statusMessageGeneration,
  });
}
