import type { FactoryProvider } from '@nestjs/common';

import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { Clock } from '../../../../application/ports/outbound/time/session/clock.port.js';
import { GetRecentAuthentication } from '../../../../application/use-cases/queries/session/get-recent-authentication/get-recent-authentication.use-case.js';
import { CLOCK } from '../../../tokens/session/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/session/unit-of-work.token.js';

/**
 * Constant getRecentAuthenticationProvider
 *
 * @description
 * Builds the read of the window of recent authentication of a session the gateway checks before
 * another service, in a system transaction.
 *
 * @type {FactoryProvider<GetRecentAuthentication>}
 */
export const getRecentAuthenticationProvider: FactoryProvider<GetRecentAuthentication> = {
  provide: GetRecentAuthentication,
  inject: [UNIT_OF_WORK, CLOCK],
  useFactory: (unitOfWork: SessionsUnitOfWork, clock: Clock): GetRecentAuthentication =>
    new GetRecentAuthentication(unitOfWork, clock),
};
