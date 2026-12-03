/**
 * Interface SignUpInput
 *
 * @description
 * A sign-up as the Inscription screen sends it (`SignUpRequest` of the contract).
 */
export interface SignUpInput {
  // #region Properties
  /**
   * Property name
   *
   * @description
   * Full name as typed.
   *
   * @type {string}
   * @readonly
   */
  readonly name: string;

  /**
   * Property email
   *
   * @description
   * Address to sign up, as typed.
   *
   * @type {string}
   * @readonly
   */
  readonly email: string;

  /**
   * Property password
   *
   * @description
   * The new password; never logged, hashed before anything is stored.
   *
   * @type {string}
   * @readonly
   */
  readonly password: string;

  /**
   * Property acceptTerms
   *
   * @description
   * Whether the person accepts the terms of use and the privacy policy.
   *
   * @type {boolean}
   * @readonly
   */
  readonly acceptTerms: boolean;

  /**
   * Property language
   *
   * @description
   * BCP 47 tag of the web application build the person signs up from, forwarded unchanged by the
   * gateway; it becomes the language of the account and of its emails, `en` without it.
   *
   * @type {string | undefined}
   * @readonly
   */
  readonly language?: string | undefined;
  // #endregion
}
