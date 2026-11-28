import { describe, expect, it } from 'vitest';

import { isWellFormedText } from './well-formed-text.validator.js';

/** A high surrogate alone, as the JSON escape of an unpaired one decodes to. */
const HIGH: string = String.fromCharCode(0xd83d);

/** A low surrogate alone. */
const LOW: string = String.fromCharCode(0xde42);

describe('isWellFormedText', () => {
  it('accepts text with paired surrogates, as an emoji takes', () => {
    expect(isWellFormedText('En réunion 🙂')).toBe(true);
    expect(isWellFormedText(`${HIGH}${LOW}`)).toBe(true);
  });

  it.each([
    ['a high surrogate at the end', `En réunion ${HIGH}`],
    ['a high surrogate before another character', `${HIGH}a`],
    ['a low surrogate alone', `${LOW}En réunion`],
    ['two high surrogates', `${HIGH}${HIGH}${LOW}`],
  ])('refuses %s', (_case: string, text: string) => {
    expect(isWellFormedText(text)).toBe(false);
  });
});
