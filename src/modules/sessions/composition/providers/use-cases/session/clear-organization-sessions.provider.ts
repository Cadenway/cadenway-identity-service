import type { FactoryProvider } from '@nestjs/common';

import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { Clock } from '../../../../application/ports/outbound/time/session/clock.port.js';
import { ClearOrganizationSessions } from '../../../../application/use-cases/commands/session/clear-organization-sessions/clear-organization-sessions.use-case.js';
import { CLOCK } from '../../../tokens/session/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/session/unit-of-work.token.js';

/** Builds the clearing of the sessions of an organization in a system transaction of its own. */
export const clearOrganizationSessionsProvider: FactoryProvider<ClearOrganizationSessions> = {
  provide: ClearOrganizationSessions,
  inject: [UNIT_OF_WORK, CLOCK],
  useFactory: (unitOfWork: SessionsUnitOfWork, clock: Clock): ClearOrganizationSessions =>
    new ClearOrganizationSessions(unitOfWork, clock),
};
