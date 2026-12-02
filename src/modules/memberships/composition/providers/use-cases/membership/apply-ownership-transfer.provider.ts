import type { FactoryProvider } from '@nestjs/common';

import type { DeletedOrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import type { MembershipsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/memberships-unit-of-work.port.js';
import { ApplyOwnershipTransfer } from '../../../../application/use-cases/commands/membership/apply-ownership-transfer/apply-ownership-transfer.use-case.js';
import { DELETED_ORGANIZATIONS } from '../../../tokens/membership/deleted-organizations.token.js';
import { TENANT_UNIT_OF_WORK } from '../../../tokens/membership/tenant-unit-of-work.token.js';

/**
 * Constant applyOwnershipTransferProvider
 *
 * @description
 * Builds the use case that applies a transfer of ownership to the copy, in the tenant transaction
 * of its event.
 *
 * @type {FactoryProvider<ApplyOwnershipTransfer>}
 */
export const applyOwnershipTransferProvider: FactoryProvider<ApplyOwnershipTransfer> = {
  provide: ApplyOwnershipTransfer,
  inject: [TENANT_UNIT_OF_WORK, DELETED_ORGANIZATIONS],
  useFactory: (
    unitOfWork: MembershipsUnitOfWork,
    deletedOrganizations: DeletedOrganizationsUnitOfWork,
  ): ApplyOwnershipTransfer => new ApplyOwnershipTransfer(unitOfWork, deletedOrganizations),
};
