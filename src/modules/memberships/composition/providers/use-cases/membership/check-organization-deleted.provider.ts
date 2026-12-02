import type { FactoryProvider } from '@nestjs/common';

import type { MembershipsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/memberships-unit-of-work.port.js';
import { CheckOrganizationDeleted } from '../../../../application/use-cases/queries/membership/check-organization-deleted/check-organization-deleted.use-case.js';
import { SYSTEM_UNIT_OF_WORK } from '../../../tokens/membership/system-unit-of-work.token.js';

/**
 * Constant checkOrganizationDeletedProvider
 *
 * @description
 * Builds the check of the tombstone on the system unit of work, which joins the system transaction
 * of its caller and holds the shared lock of the organization until it ends.
 *
 * @type {FactoryProvider<CheckOrganizationDeleted>}
 */
export const checkOrganizationDeletedProvider: FactoryProvider<CheckOrganizationDeleted> = {
  provide: CheckOrganizationDeleted,
  inject: [SYSTEM_UNIT_OF_WORK],
  useFactory: (unitOfWork: MembershipsUnitOfWork): CheckOrganizationDeleted =>
    new CheckOrganizationDeleted(unitOfWork),
};
