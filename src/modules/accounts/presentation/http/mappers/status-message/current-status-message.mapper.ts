import type { CurrentStatusMessage } from '@cadenway/contracts/types/internal/identity-service';

import type { GetStatusMessageOutput } from '../../../../application/use-cases/queries/status-message/get-status-message/get-status-message.output.js';

/**
 * Maps the status message of a read or a save, with its version, to `CurrentStatusMessage` of the
 * contract: `clearsAt` as a UTC instant written with `Z`, `null` for `never`, and
 * `statusMessage: null` without a current one.
 */
export function toCurrentStatusMessage(result: GetStatusMessageOutput): CurrentStatusMessage {
  const { statusMessage } = result;
  return {
    statusMessage:
      statusMessage === null
        ? null
        : {
            icon: statusMessage.icon,
            text: statusMessage.text,
            clearAfter: statusMessage.clearAfter,
            clearsAt: statusMessage.clearsAt === null ? null : statusMessage.clearsAt.toISOString(),
          },
    version: result.version,
  };
}
