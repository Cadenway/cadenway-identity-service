import type { ReauthenticationMethod } from '../../../../models/authentication-policy/reauthentication-method.model.js';

/**
 * Interface ReauthenticationMethods
 *
 * @description
 * The methods that confirm the person of an account, owned by the sessions module and bound to the
 * accounts module, which alone knows the password, the two-step verification and the social links
 * of the account. Read in a transaction of its own, after the one of the change ended.
 */
export interface ReauthenticationMethods {
  // #region Methods
  /**
   * Method find
   *
   * @description
   * The methods the re-authentication route accepts for the account.
   *
   * @param {string} userId - The person, the actor.
   * @returns {Promise<readonly ReauthenticationMethod[]>} The methods of the refusal.
   */
  find(userId: string): Promise<readonly ReauthenticationMethod[]>;
  // #endregion
}
