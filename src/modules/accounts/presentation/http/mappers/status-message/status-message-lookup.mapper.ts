import type { StatusMessageLookupResult } from '@cadenway/contracts/types/internal/identity-service';

import type { LookupStatusMessagesOutput } from '../../../../application/use-cases/queries/status-message/lookup-status-messages/lookup-status-messages.output.js';
import { toCurrentStatusMessage } from './current-status-message.mapper.js';

/**
 * Maps a lookup to `StatusMessageLookupResult` of the contract: each item is its `userId` with the
 * `statusMessage` and `version` of `CurrentStatusMessage`, `clearsAt` written in UTC with `Z`.
 */
export function toStatusMessageLookupResult(
  output: LookupStatusMessagesOutput,
): StatusMessageLookupResult {
  return {
    items: output.items.map((item) => ({
      userId: item.userId,
      ...toCurrentStatusMessage(item),
    })),
  };
}
