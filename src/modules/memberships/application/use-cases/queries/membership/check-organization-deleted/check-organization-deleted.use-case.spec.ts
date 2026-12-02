import { describe, expect, it } from 'vitest';

import {
  InMemoryDeletedOrganizations,
  InMemoryMemberships,
} from '../../../commands/membership/memberships.fixture.js';
import { CheckOrganizationDeleted } from './check-organization-deleted.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const STUDIO_SUD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b40';

describe('CheckOrganizationDeleted', () => {
  it('answers true for an organization with a tombstone only', async () => {
    const store = new InMemoryMemberships();
    const check = new CheckOrganizationDeleted(store);
    await expect(check.execute({ organizationId: ATELIER_NORD })).resolves.toBe(false);

    await new InMemoryDeletedOrganizations(store).record(ATELIER_NORD);

    await expect(check.execute({ organizationId: ATELIER_NORD })).resolves.toBe(true);
    await expect(check.execute({ organizationId: STUDIO_SUD })).resolves.toBe(false);
  });
});
