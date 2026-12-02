import type { FactoryProvider } from '@nestjs/common';

import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { Clock } from '../../../../application/ports/outbound/time/session/clock.port.js';
import { EndOrganizationSessions } from '../../../../application/use-cases/commands/session/end-organization-sessions/end-organization-sessions.use-case.js';
import { CLOCK } from '../../../tokens/session/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/session/unit-of-work.token.js';

/** Builds the settling of the sessions of a deleted organization in a system transaction. */
export const endOrganizationSessionsProvider: FactoryProvider<EndOrganizationSessions> = {
  provide: EndOrganizationSessions,
  inject: [UNIT_OF_WORK, CLOCK],
  useFactory: (unitOfWork: SessionsUnitOfWork, clock: Clock): EndOrganizationSessions =>
    new EndOrganizationSessions(unitOfWork, clock),
};
