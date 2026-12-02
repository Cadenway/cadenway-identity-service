import { TenantTransactionRunner } from '@cadenway/nest-common/database';
import type { FactoryProvider } from '@nestjs/common';

import { EraseOrganizationSamlData } from '../../../../application/use-cases/commands/federated-sign-in/erase-organization-saml-data/erase-organization-saml-data.use-case.js';
import { TenantOrganizationSamlDataUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/federated-sign-in/tenant-organization-saml-data.unit-of-work.js';

/** Builds the erasure of the SAML data of a deleted organization on the tenant runner. */
export const eraseOrganizationSamlDataProvider: FactoryProvider<EraseOrganizationSamlData> = {
  provide: EraseOrganizationSamlData,
  inject: [TenantTransactionRunner],
  useFactory: (runner: TenantTransactionRunner): EraseOrganizationSamlData =>
    new EraseOrganizationSamlData(new TenantOrganizationSamlDataUnitOfWork(runner)),
};
