import type { ReauthenticationMethod } from '../../../../models/authentication/reauthentication-method.model.js';

/**
 * Interface FindReauthenticationMethodsOutput
 *
 * @description
 * What `details.methods` of `auth.reauthentication-required` holds for the account.
 */
export interface FindReauthenticationMethodsOutput {
  // #region Properties
  /**
   * Property methods
   *
   * @description
   * The methods the re-authentication route accepts for the account.
   *
   * @type {readonly ReauthenticationMethod[]}
   * @readonly
   */
  readonly methods: readonly ReauthenticationMethod[];
  // #endregion
}
