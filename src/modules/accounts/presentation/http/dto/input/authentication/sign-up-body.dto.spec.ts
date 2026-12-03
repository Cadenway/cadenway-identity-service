import { ZodValidationPipe } from '@cadenway/nest-common';
import type { ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { SignUpBody } from './sign-up-body.dto.js';

const BODY: ArgumentMetadata = { type: 'body', metatype: SignUpBody };

/** The sign-up of Camille Martin on the Inscription screen, as the contract's example. */
const SIGN_UP = {
  name: 'Camille Martin',
  email: 'camille.martin@ateliernord.fr',
  password: 'atelier-nord-sprint-14',
  acceptTerms: true,
} as const;

/**
 * Validates a body as the global pipe of the kit does.
 *
 * @param value - The body.
 * @returns The parsed body.
 */
function parse(value: unknown): unknown {
  return new ZodValidationPipe().transform(value, BODY);
}

describe('SignUpBody', () => {
  it.each(['en', 'fr', 'FR-ca'])('keeps the language %s of the sign-up as sent', (language) => {
    expect(parse({ ...SIGN_UP, language })).toEqual({ ...SIGN_UP, language });
  });

  it('accepts a sign-up without a language and adds none', () => {
    expect(parse(SIGN_UP)).toEqual(SIGN_UP);
  });

  it('refuses a language that is not a string', () => {
    expect(() => parse({ ...SIGN_UP, language: 33 })).toThrow(
      expect.objectContaining({
        problem: expect.objectContaining({ status: 400, code: 'request.invalid' }) as unknown,
      }) as Error,
    );
  });
});
