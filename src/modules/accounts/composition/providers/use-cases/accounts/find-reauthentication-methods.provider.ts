import type { FactoryProvider } from '@nestjs/common';

import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { FindReauthenticationMethods } from '../../../../application/use-cases/queries/authentication/find-reauthentication-methods/find-reauthentication-methods.use-case.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';

/**
 * Constant findReauthenticationMethodsProvider
 *
 * @description
 * Builds `FindReauthenticationMethods` on the system unit of work of the accounts module, for the
 * guarded routes of the api-tokens and sessions modules.
 *
 * @type {FactoryProvider<FindReauthenticationMethods>}
 */
export const findReauthenticationMethodsProvider: FactoryProvider<FindReauthenticationMethods> = {
  provide: FindReauthenticationMethods,
  inject: [UNIT_OF_WORK],
  useFactory: (unitOfWork: AccountsUnitOfWork): FindReauthenticationMethods =>
    new FindReauthenticationMethods(unitOfWork),
};
