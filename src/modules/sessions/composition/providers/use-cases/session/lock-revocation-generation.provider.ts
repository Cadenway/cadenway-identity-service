import type { FactoryProvider } from '@nestjs/common';

import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import { LockRevocationGeneration } from '../../../../application/use-cases/commands/session/lock-revocation-generation/lock-revocation-generation.use-case.js';
import { UNIT_OF_WORK } from '../../../tokens/session/unit-of-work.token.js';

/**
 * Constant lockRevocationGenerationProvider
 *
 * @description
 * Builds the lock of the session revocation generation of an account, in the system transaction of
 * its caller.
 *
 * @type {FactoryProvider<LockRevocationGeneration>}
 */
export const lockRevocationGenerationProvider: FactoryProvider<LockRevocationGeneration> = {
  provide: LockRevocationGeneration,
  inject: [UNIT_OF_WORK],
  useFactory: (unitOfWork: SessionsUnitOfWork): LockRevocationGeneration =>
    new LockRevocationGeneration(unitOfWork),
};
