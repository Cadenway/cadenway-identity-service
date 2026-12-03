/**
 * Function signUpLanguage
 *
 * @description
 * The language a sign-up gives the account (`Language` and `signUpInternal`,
 * `@cadenway/contracts` 0.61.0), whose schema accepts any string. The platform's BCP 47 parser
 * decides what a tag is (`Intl.getCanonicalLocales`, Unicode BCP 47 locale identifiers):
 *
 * - a valid tag of at most `maxLength` characters is kept exactly as sent, case included, since
 *   the emails compare it without regard to case;
 * - a longer valid tag is reduced to the language, script and region `Intl.Locale` reads from it,
 *   in their canonical case (`fr-FR-u-ca-gregory-hc-h23-nu-latn-tz-frpar` gives `fr-FR`), so its
 *   emails keep their language; `fallback` if even that is longer than `maxLength`;
 * - a value the parser refuses (empty, spaces, NUL or other control characters, `fr-u`,
 *   `fr-FR-CA`, an extended language subtag such as `zh-yue`, private-use `x-…`, grandfathered
 *   irregular tags) and an absent one give `fallback`, the language of an account created without
 *   one.
 *
 * @param {string | undefined} language - The value the sign-up carries, or `undefined`.
 * @param {string} fallback - The language of an account created without one.
 * @param {number} maxLength - The longest language the account keeps.
 * @returns {string} The language of the account.
 */
export function signUpLanguage(
  language: string | undefined,
  fallback: string,
  maxLength: number,
): string {
  if (language === undefined) {
    return fallback;
  }
  let locale: Intl.Locale;
  try {
    Intl.getCanonicalLocales(language);
    locale = new Intl.Locale(language);
  } catch {
    return fallback;
  }
  if (language.length <= maxLength) {
    return language;
  }
  const reduced: string = [locale.language, locale.script, locale.region]
    .filter((subtag: string | undefined): subtag is string => subtag !== undefined)
    .join('-');
  return reduced.length <= maxLength ? reduced : fallback;
}
