import type { FactoryProvider } from '@nestjs/common';

import type { DeletedOrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import { RecordDeletedOrganization } from '../../../../application/use-cases/commands/membership/record-deleted-organization/record-deleted-organization.use-case.js';
import { DELETED_ORGANIZATIONS } from '../../../tokens/membership/deleted-organizations.token.js';

/** Builds the tombstone record that joins the tenant transaction of its caller. */
export const recordDeletedOrganizationProvider: FactoryProvider<RecordDeletedOrganization> = {
  provide: RecordDeletedOrganization,
  inject: [DELETED_ORGANIZATIONS],
  useFactory: (deletedOrganizations: DeletedOrganizationsUnitOfWork): RecordDeletedOrganization =>
    new RecordDeletedOrganization(deletedOrganizations),
};
