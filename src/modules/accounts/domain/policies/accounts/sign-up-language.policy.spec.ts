import { describe, expect, it } from 'vitest';

import { signUpLanguage } from './sign-up-language.policy.js';

/**
 * Function language
 *
 * @description
 * The language of an account signed up with a value, `en` by default and 35 characters at most,
 * as the account aggregate calls the policy.
 *
 * @param {string | undefined} value - The value of the sign-up.
 * @returns {string} The language of the account.
 */
function language(value: string | undefined): string {
  return signUpLanguage(value, 'en', 35);
}

describe('signUpLanguage', () => {
  it.each(['en', 'fr', 'FR-ca', 'fr-FR', 'zh-Hant-TW', 'es-419', 'de-CH-1996', 'sr-Latn-RS'])(
    'keeps the well-formed tag %s exactly as sent',
    (tag: string) => {
      expect(language(tag)).toBe(tag);
    },
  );

  it('gives en without a language', () => {
    expect(language(undefined)).toBe('en');
  });

  it.each([
    '',
    '   ',
    ' fr',
    'fr ',
    'fr\u0000',
    'f',
    'français',
    'abcd',
    'fr--FR',
    'fr-',
    'fr_FR',
    'fr-toolongsub',
    'x-private',
    'i-klingon',
  ])('gives en for %j, which is not a well-formed tag', (value: string) => {
    expect(language(value)).toBe('en');
  });

  it('reduces a well-formed tag longer than 35 characters to its language, script and region', () => {
    expect(language('fr-FR-u-ca-gregory-hc-h23-nu-latn-tz-frpar')).toBe('fr-FR');
    expect(language('FR-ca-u-ca-gregory-hc-h23-nu-latn-tz-frpar')).toBe('FR-ca');
    expect(language('sr-Latn-RS-u-ca-gregory-hc-h23-nu-latn-tz')).toBe('sr-Latn-RS');
    expect(language('zh-yue-HK-u-ca-gregory-hc-h23-nu-latn-tz-x')).toBe('zh');
    expect(language('fr-u-ca-gregory-hc-h23-nu-latn-tz-frpar-x')).toBe('fr');
  });

  it('keeps a well-formed tag of exactly 35 characters', () => {
    const tag = 'fr-FR-u-ca-gregory-hc-h23-nu-latnxx';

    expect(tag).toHaveLength(35);
    expect(language(tag)).toBe(tag);
  });
});
