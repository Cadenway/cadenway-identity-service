/**
 * A well-formed language tag of this policy: a language subtag of 2 to 3 or 5 to 8 ASCII letters,
 * then subtags of 1 to 8 ASCII letters or digits, separated by hyphens (the `langtag` shape of
 * BCP 47, RFC 5646 section 2.1, without checking the registry). Private-use (`x-…`) and
 * grandfathered irregular tags are not accepted.
 */
const WELL_FORMED_TAG: RegExp = /^(?:[A-Za-z]{2,3}|[A-Za-z]{5,8})(?:-[A-Za-z0-9]{1,8})*$/u;

/** Script subtag: 4 letters (`Latn`). */
const SCRIPT_SUBTAG: RegExp = /^[A-Za-z]{4}$/u;

/** Region subtag: 2 letters or 3 digits (`FR`, `419`). */
const REGION_SUBTAG: RegExp = /^(?:[A-Za-z]{2}|[0-9]{3})$/u;

/**
 * Function signUpLanguage
 *
 * @description
 * The language a sign-up gives the account (`Language` and `signUpInternal`,
 * `@cadenway/contracts` 0.61.0), whose schema accepts any string:
 *
 * - a well-formed tag (`WELL_FORMED_TAG`) of at most `maxLength` characters is kept exactly as
 *   sent, case included, since the emails compare it without regard to case;
 * - a longer well-formed tag keeps its leading language, script and region subtags
 *   (`fr-FR-u-ca-gregory-hc-h23-nu-latn-tz-frpar` gives `fr-FR`), so its emails keep their
 *   language;
 * - a value that is not a well-formed tag (empty, spaces, control characters, `x-…`) and an absent
 *   one give `fallback`, the language of an account created without one.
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
  if (language === undefined || !WELL_FORMED_TAG.test(language)) {
    return fallback;
  }
  if (language.length <= maxLength) {
    return language;
  }
  const [primary = fallback, ...rest] = language.split('-');
  const kept: string[] = [primary];
  let next: string | undefined = rest.shift();
  if (next !== undefined && SCRIPT_SUBTAG.test(next)) {
    kept.push(next);
    next = rest.shift();
  }
  if (next !== undefined && REGION_SUBTAG.test(next)) {
    kept.push(next);
  }
  return kept.join('-');
}
