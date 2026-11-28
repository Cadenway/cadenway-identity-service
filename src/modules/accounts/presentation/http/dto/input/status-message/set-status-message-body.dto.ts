import { SetStatusMessageInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';
import type { z } from 'zod';

import { isWellFormedText } from '../../../validation/status-message/well-formed-text.validator.js';

/**
 * The check of `StatusMessageText` the generated schema cannot express: the text is well-formed
 * UTF-16, without an unpaired surrogate, which the database could not store. A failure is one issue
 * on `text`, never echoing the value.
 */
function checkStatusMessage(
  body: z.infer<typeof SetStatusMessageInternalBody>,
  context: z.RefinementCtx,
): void {
  if (!isWellFormedText(body.text)) {
    context.addIssue({
      code: 'custom',
      path: ['text'],
      message: 'Expected well-formed UTF-16 text',
    });
  }
}

/**
 * Body of `PUT /internal/v1/users/{userId}/status-message`, `StatusMessageInput` of the contract,
 * validated with its generated schema and `checkStatusMessage`: every member required, no other
 * one, the text of 80 UTF-16 code units at most with one visible character on one line, and
 * well-formed. Any failure answers `400 request.invalid` before the use case runs.
 */
export class SetStatusMessageBody extends zodDto(
  SetStatusMessageInternalBody.superRefine(checkStatusMessage),
) {}
