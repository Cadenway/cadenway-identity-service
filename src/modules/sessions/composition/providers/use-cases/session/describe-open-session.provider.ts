import type { FactoryProvider } from '@nestjs/common';

import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { Clock } from '../../../../application/ports/outbound/time/session/clock.port.js';
import { DescribeOpenSession } from '../../../../application/use-cases/queries/session/describe-open-session/describe-open-session.use-case.js';
import { CLOCK } from '../../../tokens/session/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/session/unit-of-work.token.js';

/**
 * Constant describeOpenSessionProvider
 *
 * @description
 * Builds the read of an open session for the desktop sign-in handoff, in the system transaction of
 * its caller.
 *
 * @type {FactoryProvider<DescribeOpenSession>}
 */
export const describeOpenSessionProvider: FactoryProvider<DescribeOpenSession> = {
  provide: DescribeOpenSession,
  inject: [UNIT_OF_WORK, CLOCK],
  useFactory: (unitOfWork: SessionsUnitOfWork, clock: Clock): DescribeOpenSession =>
    new DescribeOpenSession(unitOfWork, clock),
};
