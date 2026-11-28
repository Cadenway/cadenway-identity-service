import { ZodValidationPipe } from '@cadenway/nest-common';
import type { ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { SetStatusMessageBody } from './set-status-message-body.dto.js';

const BODY: ArgumentMetadata = { type: 'body', metatype: SetStatusMessageBody };

/**
 * Validates a body as the global pipe of the kit does.
 *
 * @param value - The body.
 * @returns The parsed body.
 */
function parse(value: unknown): unknown {
  return new ZodValidationPipe().transform(value, BODY);
}

describe('SetStatusMessageBody', () => {
  it('accepts a message with a valid emoji', () => {
    expect(parse({ icon: 'chat', text: 'En réunion 🙂', clearAfter: 'never' })).toEqual({
      icon: 'chat',
      text: 'En réunion 🙂',
      clearAfter: 'never',
    });
  });

  it('refuses an unpaired surrogate as request.invalid with one issue on text', () => {
    let problem: unknown;
    try {
      parse({
        icon: 'chat',
        text: `En réunion ${String.fromCharCode(0xd83d)}`,
        clearAfter: 'never',
      });
    } catch (error) {
      problem = error;
    }

    expect(problem).toMatchObject({
      problem: {
        status: 400,
        code: 'request.invalid',
        details: { issues: [expect.objectContaining({ in: 'body', path: 'text' }) as unknown] },
      },
    });
  });
});
