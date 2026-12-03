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
    'keeps the valid tag %s exactly as sent',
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
    'fr\n',
    'f',
    'français',
    'abcd',
    'fr--FR',
    'fr-',
    'fr_FR',
    'fr-toolongsub',
    'fr-u',
    'fr-FR-CA',
    'zh-yue-Hant-HK-u-ca-gregory-nu-hanidec',
    'x-private',
    'i-klingon',
  ])('gives en for %j, which the BCP 47 parser refuses', (value: string) => {
    expect(language(value)).toBe('en');
  });

  it('reduces a valid tag longer than 35 characters to its language, script and region', () => {
    expect(language('fr-FR-u-ca-gregory-hc-h23-nu-latn-tz-frpar')).toBe('fr-FR');
    expect(language('FR-ca-u-ca-gregory-hc-h23-nu-latn-tz-frpar')).toBe('fr-CA');
    expect(language('sr-Latn-RS-u-ca-gregory-hc-h23-nu-latn-tz')).toBe('sr-Latn-RS');
    expect(language('yue-Hant-HK-u-ca-gregory-nu-hanidec-hc-h23')).toBe('yue-Hant-HK');
    expect(language('fr-u-ca-gregory-hc-h23-nu-latn-tz-frpar-ms-uksystem')).toBe('fr');
  });

  it('keeps a valid tag of exactly 35 characters', () => {
    const tag = 'fr-FR-u-ca-gregory-hc-h23-nu-latnxx';

    expect(tag).toHaveLength(35);
    expect(language(tag)).toBe(tag);
  });

  it('gives the fallback when even the reduced tag is longer than the bound', () => {
    expect(signUpLanguage('sr-Latn-RS-u-ca-gregory', 'en', 8)).toBe('en');
  });
});
