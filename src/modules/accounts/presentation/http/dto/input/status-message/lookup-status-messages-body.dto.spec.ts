import { randomUUID } from 'node:crypto';

import { ZodValidationPipe } from '@cadenway/nest-common';
import type { ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { LookupStatusMessagesBody } from './lookup-status-messages-body.dto.js';

const BODY: ArgumentMetadata = { type: 'body', metatype: LookupStatusMessagesBody };

/** Camille Martin (CM), of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/**
 * Validates a body as the global pipe of the kit does.
 *
 * @param value - The body.
 * @returns The parsed body.
 */
function parse(value: unknown): unknown {
  return new ZodValidationPipe().transform(value, BODY);
}

/**
 * The problem a body is refused with.
 *
 * @param value - The body.
 * @returns The thrown error.
 */
function refusalOf(value: unknown): unknown {
  try {
    parse(value);
  } catch (error: unknown) {
    return error;
  }
  throw new Error('The body was accepted.');
}

describe('LookupStatusMessagesBody', () => {
  it('accepts an empty list', () => {
    expect(parse({ userIds: [] })).toEqual({ userIds: [] });
  });

  it('accepts 100 ids, repeated and uppercase ones included', () => {
    const userIds = [
      CAMILLE_ID,
      CAMILLE_ID.toUpperCase(),
      ...Array.from({ length: 98 }, () => randomUUID()),
    ];

    expect(parse({ userIds })).toEqual({ userIds });
  });

  it.each([
    ['101 ids', { userIds: Array.from({ length: 101 }, () => randomUUID()) }],
    ['an id that is not a UUID', { userIds: ['CM'] }],
    ['no userIds', {}],
    ['userIds that is not a list', { userIds: CAMILLE_ID }],
    ['another member', { userIds: [CAMILLE_ID], organizationId: CAMILLE_ID }],
  ])('refuses %s as request.invalid', (_case: string, body: object) => {
    expect(refusalOf(body)).toMatchObject({
      problem: { status: 400, code: 'request.invalid' },
    });
  });
});
