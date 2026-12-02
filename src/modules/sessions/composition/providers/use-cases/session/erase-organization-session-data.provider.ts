import { TenantTransactionRunner } from '@cadenway/nest-common/database';
import type { FactoryProvider } from '@nestjs/common';

import { EraseOrganizationSessionData } from '../../../../application/use-cases/commands/session/erase-organization-session-data/erase-organization-session-data.use-case.js';
import { TenantOrganizationSessionDataUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/session/tenant-organization-session-data.unit-of-work.js';

/** Builds the erasure of the session data of a deleted organization on the tenant runner. */
export const eraseOrganizationSessionDataProvider: FactoryProvider<EraseOrganizationSessionData> = {
  provide: EraseOrganizationSessionData,
  inject: [TenantTransactionRunner],
  useFactory: (runner: TenantTransactionRunner): EraseOrganizationSessionData =>
    new EraseOrganizationSessionData(new TenantOrganizationSessionDataUnitOfWork(runner)),
};
