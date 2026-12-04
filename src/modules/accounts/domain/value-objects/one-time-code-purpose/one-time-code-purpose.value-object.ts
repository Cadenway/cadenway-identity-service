/**
 * Type OneTimeCodePurpose
 *
 * @description
 * What a code proves: the address of a sign-up, a sign-in without a password, a new address, or
 * recent authentication of an existing session. Reauthentication has a dedicated delivery event.
 *
 * @type {'email-verification' | 'sign-in' | 'email-change' | 'reauthentication'}
 */
export type OneTimeCodePurpose =
  'email-verification' | 'sign-in' | 'email-change' | 'reauthentication';

/**
 * Constant ONE_TIME_CODE_PURPOSES
 *
 * @description
 * Every stored purpose. The `CHECK` constraint of the table lists the same values.
 *
 * @type {readonly OneTimeCodePurpose[]}
 */
export const ONE_TIME_CODE_PURPOSES: readonly OneTimeCodePurpose[] = [
  'email-verification',
  'sign-in',
  'email-change',
  'reauthentication',
];
