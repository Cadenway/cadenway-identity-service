import type { FactoryProvider } from '@nestjs/common';

import { GetRecentAuthentication } from '../../../../../sessions/public/session/get-recent-authentication.js';
import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { GetAccountRecentAuthentication } from '../../../../application/use-cases/queries/authentication/get-account-recent-authentication/get-account-recent-authentication.use-case.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';

/** Composes the account challenge lookup with the session module's read operation. */
export const getAccountRecentAuthenticationProvider: FactoryProvider<GetAccountRecentAuthentication> =
  {
    provide: GetAccountRecentAuthentication,
    inject: [UNIT_OF_WORK, GetRecentAuthentication],
    useFactory: (
      unitOfWork: AccountsUnitOfWork,
      recentAuthentication: GetRecentAuthentication,
    ): GetAccountRecentAuthentication =>
      new GetAccountRecentAuthentication(unitOfWork, recentAuthentication),
  };
