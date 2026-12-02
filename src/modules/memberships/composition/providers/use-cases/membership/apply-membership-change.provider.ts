import type { FactoryProvider } from '@nestjs/common';

import type { DeletedOrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import type { MembershipsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/memberships-unit-of-work.port.js';
import { ApplyMembershipChange } from '../../../../application/use-cases/commands/membership/apply-membership-change/apply-membership-change.use-case.js';
import { DELETED_ORGANIZATIONS } from '../../../tokens/membership/deleted-organizations.token.js';
import { TENANT_UNIT_OF_WORK } from '../../../tokens/membership/tenant-unit-of-work.token.js';

/**
 * Constant applyMembershipChangeProvider
 *
 * @description
 * Builds the use case of the member event handlers on the tenant unit of work.
 *
 * @type {FactoryProvider<ApplyMembershipChange>}
 */
export const applyMembershipChangeProvider: FactoryProvider<ApplyMembershipChange> = {
  provide: ApplyMembershipChange,
  inject: [TENANT_UNIT_OF_WORK, DELETED_ORGANIZATIONS],
  useFactory: (
    unitOfWork: MembershipsUnitOfWork,
    deletedOrganizations: DeletedOrganizationsUnitOfWork,
  ): ApplyMembershipChange => new ApplyMembershipChange(unitOfWork, deletedOrganizations),
};
