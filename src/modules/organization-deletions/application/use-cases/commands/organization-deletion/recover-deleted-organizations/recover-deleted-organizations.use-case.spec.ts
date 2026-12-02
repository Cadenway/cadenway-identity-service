import { beforeEach, describe, expect, it } from 'vitest';

import { ApplyOrganizationDeleted } from '../apply-organization-deleted/apply-organization-deleted.use-case.js';
import {
  FakeDeletedOrganizations,
  FakeOrganizationContexts,
  InMemoryDeletionRecovery,
  InMemoryOrganizationDeletions,
} from '../organization-deletions.fixture.js';
import { RecoverDeletedOrganizations } from './recover-deleted-organizations.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const STUDIO_SUD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b40';
const STUDIO_PIVOT = '019a5f40-2b6d-7e1a-8c3f-5d7e9a1b3c50';
const NOW = new Date('2027-01-02T12:30:00Z');

describe('RecoverDeletedOrganizations', () => {
  let store: InMemoryOrganizationDeletions;
  let exported: FakeDeletedOrganizations;
  let recovery: InMemoryDeletionRecovery;
  let tombstones: string[];
  let recover: RecoverDeletedOrganizations;
  const signal = new AbortController().signal;

  beforeEach(() => {
    store = new InMemoryOrganizationDeletions();
    exported = new FakeDeletedOrganizations();
    recovery = new InMemoryDeletionRecovery(store);
    tombstones = [];
    const applyDeleted = new ApplyOrganizationDeleted(store, {
      record: (organizationId: string): Promise<void> => {
        tombstones.push(organizationId);
        return Promise.resolve();
      },
    });
    recover = new RecoverDeletedOrganizations(
      exported,
      recovery,
      applyDeleted,
      store,
      new FakeOrganizationContexts(store),
      { now: () => NOW },
    );
    exported.pages.set('start', {
      items: [
        { organizationId: STUDIO_PIVOT, deletedAt: new Date('2026-11-20T03:00:00Z') },
        { organizationId: ATELIER_NORD, deletedAt: new Date('2027-01-02T12:00:00Z') },
      ],
      nextCursor: 'after-atelier-nord',
    });
    exported.pages.set('after-atelier-nord', {
      items: [{ organizationId: STUDIO_SUD, deletedAt: new Date('2027-01-02T12:10:00Z') }],
      nextCursor: null,
    });
  });

  it('applies every missed deletion in its organization and keeps the cursor of the last page', async () => {
    await expect(recover.execute(signal)).resolves.toMatchObject({ read: 3 });

    expect(tombstones).toEqual([STUDIO_PIVOT, ATELIER_NORD, STUDIO_SUD]);
    expect(store.jobs.filter((job) => job.occurrence === 'erasure')).toEqual([
      { kind: 'erasure', organizationId: STUDIO_PIVOT, occurrence: 'erasure' },
      { kind: 'erasure', organizationId: ATELIER_NORD, occurrence: 'erasure' },
      { kind: 'erasure', organizationId: STUDIO_SUD, occurrence: 'erasure' },
    ]);
    expect(recovery.cursor).toBe('after-atelier-nord');
  });

  it('reads the last page again next time and changes nothing for a known deletion', async () => {
    await recover.execute(signal);
    exported.reads.length = 0;

    await recover.execute(signal);

    expect(exported.reads).toEqual(['after-atelier-nord']);
    expect(tombstones).toHaveLength(3);
  });

  it('enqueues again, once an hour, the erasures left unfinished for more than an hour', async () => {
    await recover.execute(signal);
    const resumed = store.jobs.filter((job) => job.occurrence.startsWith('resume:'));

    expect(resumed).toEqual([
      { kind: 'erasure', organizationId: STUDIO_PIVOT, occurrence: 'resume:2027-01-02T12' },
    ]);
    await recover.execute(signal);
    expect(store.jobs.filter((job) => job.occurrence.startsWith('resume:'))).toHaveLength(1);
  });

  it('keeps the stored cursor when the export fails', async () => {
    recovery.cursor = 'after-atelier-nord';
    const failing = new RecoverDeletedOrganizations(
      { page: () => Promise.reject(new Error('unavailable')) },
      recovery,
      new ApplyOrganizationDeleted(store, { record: () => Promise.resolve() }),
      store,
      new FakeOrganizationContexts(store),
      { now: () => NOW },
    );

    await expect(failing.execute(signal)).rejects.toThrow('unavailable');
    expect(recovery.cursor).toBe('after-atelier-nord');
  });
});
