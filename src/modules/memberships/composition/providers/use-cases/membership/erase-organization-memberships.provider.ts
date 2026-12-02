import type { FactoryProvider } from '@nestjs/common';

import type { DeletedOrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import { EraseOrganizationMemberships } from '../../../../application/use-cases/commands/membership/erase-organization-memberships/erase-organization-memberships.use-case.js';
import { DELETED_ORGANIZATIONS } from '../../../tokens/membership/deleted-organizations.token.js';

/** Builds the erasure of the memberships of a deleted organization on the tenant runner. */
export const eraseOrganizationMembershipsProvider: FactoryProvider<EraseOrganizationMemberships> = {
  provide: EraseOrganizationMemberships,
  inject: [DELETED_ORGANIZATIONS],
  useFactory: (
    deletedOrganizations: DeletedOrganizationsUnitOfWork,
  ): EraseOrganizationMemberships => new EraseOrganizationMemberships(deletedOrganizations),
};
