import type { FactoryProvider } from '@nestjs/common';

import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import { AdvanceRevocationGeneration } from '../../../../application/use-cases/commands/session/advance-revocation-generation/advance-revocation-generation.use-case.js';
import { UNIT_OF_WORK } from '../../../tokens/session/unit-of-work.token.js';

/**
 * Constant advanceRevocationGenerationProvider
 *
 * @description
 * Builds the advance of the session revocation generation of an account, in the system transaction
 * of its caller.
 *
 * @type {FactoryProvider<AdvanceRevocationGeneration>}
 */
export const advanceRevocationGenerationProvider: FactoryProvider<AdvanceRevocationGeneration> = {
  provide: AdvanceRevocationGeneration,
  inject: [UNIT_OF_WORK],
  useFactory: (unitOfWork: SessionsUnitOfWork): AdvanceRevocationGeneration =>
    new AdvanceRevocationGeneration(unitOfWork),
};
