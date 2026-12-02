import { TenantTransactionRunner } from '@cadenway/nest-common/database';
import type { FactoryProvider } from '@nestjs/common';

import type { DeletedOrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import { TenantDeletedOrganizationsUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/membership/tenant-deleted-organizations.unit-of-work.js';
import { DELETED_ORGANIZATIONS } from '../../../tokens/membership/deleted-organizations.token.js';

/** Binds the tombstones and the erasure of the copy to the tenant runner of the kit. */
export const deletedOrganizationsProvider: FactoryProvider<DeletedOrganizationsUnitOfWork> = {
  provide: DELETED_ORGANIZATIONS,
  inject: [TenantTransactionRunner],
  useFactory: (runner: TenantTransactionRunner): DeletedOrganizationsUnitOfWork =>
    new TenantDeletedOrganizationsUnitOfWork(runner),
};
