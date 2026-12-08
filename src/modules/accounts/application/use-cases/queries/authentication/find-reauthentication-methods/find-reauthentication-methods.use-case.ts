import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { AccountsUnitOfWork } from '../../../../ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { reauthenticationMethods } from '../../../../services/two-step/recent-authentication.service.js';
import type { FindReauthenticationMethodsInput } from './find-reauthentication-methods.input.js';
import type { FindReauthenticationMethodsOutput } from './find-reauthentication-methods.output.js';

/**
 * Class FindReauthenticationMethods
 *
 * @description
 * The confirmation methods of an account for the guarded routes another module serves (the
 * creation of a personal API token, the change of the authentication policy of an organization),
 * so that their `403 auth.reauthentication-required` names exactly what
 * `POST /internal/v1/sessions/{sessionId}/reauthentication` accepts for that account, as the
 * guarded routes of this module do. Reads the account in a read-only system transaction of its
 * own and writes nothing; its caller calls it once its own transaction has ended.
 */
export class FindReauthenticationMethods {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The read-only transaction of the read.
   *
   * @type {AccountsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: AccountsUnitOfWork;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transaction of the accounts module.
   *
   * @param {AccountsUnitOfWork} unitOfWork - The transaction of the read.
   * @constructor
   */
  public constructor(unitOfWork: AccountsUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Reads the methods of the account.
   *
   * @param {FindReauthenticationMethodsInput} input - The account.
   * @returns {Promise<FindReauthenticationMethodsOutput>} Its methods.
   */
  public async execute(
    input: FindReauthenticationMethodsInput,
  ): Promise<FindReauthenticationMethodsOutput> {
    return this.unitOfWork.run(
      async (store: AccountsStore): Promise<FindReauthenticationMethodsOutput> => ({
        methods: await reauthenticationMethods(store, input.userId),
      }),
      { readOnly: true },
    );
  }
  // #endregion
}
