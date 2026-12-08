import type { ReauthenticationMethod } from './reauthentication-method.model.js';

/**
 * Class ReauthenticationRequired
 *
 * @description
 * The session of the request has no recent authentication that counts for its account, or the
 * request names none (`403 auth.reauthentication-required` of `POST /internal/v1/api-tokens`,
 * decision 4 of P2c): nothing is created. The methods of the refusal are those the
 * re-authentication route accepts for the account, which the accounts module chooses.
 */
export class ReauthenticationRequired extends Error {
  // #region Properties
  /**
   * Property methods
   *
   * @description
   * The methods that confirm the account (`details.methods`); empty only for the refusal raised
   * inside the transaction of the creation, before `CreateApiToken` reads them.
   *
   * @type {readonly ReauthenticationMethod[]}
   * @readonly
   */
  public readonly methods: readonly ReauthenticationMethod[];
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the creation.
   *
   * @param {readonly ReauthenticationMethod[]} methods - The methods that confirm the account.
   * @constructor
   */
  public constructor(methods: readonly ReauthenticationMethod[] = []) {
    super('The session has no authentication in the last 10 minutes.');
    this.name = 'ReauthenticationRequired';
    this.methods = methods;
  }
  // #endregion
}
