import { beforeEach, describe, expect, it } from 'vitest';

import { ApplyOrganizationDeletionCancelled } from '../apply-organization-deletion-cancelled/apply-organization-deletion-cancelled.use-case.js';
import { InMemoryOrganizationDeletions } from '../organization-deletions.fixture.js';
import { ApplyOrganizationDeleted } from './apply-organization-deleted.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const DELETED_AT = new Date('2027-01-01T10:00:00Z');

describe('ApplyOrganizationDeleted', () => {
  let store: InMemoryOrganizationDeletions;
  let tombstones: { organizationId: string; deletedAt: Date }[];
  let apply: ApplyOrganizationDeleted;

  beforeEach(() => {
    store = new InMemoryOrganizationDeletions();
    store.organizationId = ATELIER_NORD;
    tombstones = [];
    apply = new ApplyOrganizationDeleted(
      store,
      {
        record: (organizationId: string, deletedAt: Date): Promise<void> => {
          tombstones.push({ organizationId, deletedAt });
          return Promise.resolve();
        },
      },
      { now: (): Date => new Date('2027-01-01T10:00:00Z') },
    );
  });

  it('keeps the tombstones and enqueues the erasure once, whatever the deliveries', async () => {
    const event = { organizationId: ATELIER_NORD, deletionSequence: 3, deletedAt: DELETED_AT };
    await apply.execute(event);
    await apply.execute(event);

    expect(store.states.get(ATELIER_NORD)).toMatchObject({
      status: 'deleted',
      deletionSequence: 3,
      deletedAt: DELETED_AT,
      erasedAt: null,
    });
    expect(tombstones).toEqual([{ organizationId: ATELIER_NORD, deletedAt: DELETED_AT }]);
    expect(store.jobs).toEqual([
      { kind: 'erasure', organizationId: ATELIER_NORD, occurrence: 'erasure' },
    ]);
  });

  it('wins over a cancellation applied with a higher sequence, which then changes nothing', async () => {
    const cancel = new ApplyOrganizationDeletionCancelled(store);
    await cancel.execute({ organizationId: ATELIER_NORD, deletionSequence: 4 });
    await apply.execute({
      organizationId: ATELIER_NORD,
      deletionSequence: 3,
      deletedAt: DELETED_AT,
    });
    await cancel.execute({ organizationId: ATELIER_NORD, deletionSequence: 5 });

    expect(store.states.get(ATELIER_NORD)).toMatchObject({
      status: 'deleted',
      deletionSequence: 4,
    });
  });

  it('commits nothing when the tombstone of the copy fails', async () => {
    const failing = new ApplyOrganizationDeleted(
      store,
      {
        record: () => Promise.reject(new Error('database unavailable')),
      },
      { now: (): Date => new Date('2027-01-01T10:00:00Z') },
    );

    await expect(
      failing.execute({ organizationId: ATELIER_NORD, deletionSequence: 3, deletedAt: DELETED_AT }),
    ).rejects.toThrow('database unavailable');
    expect(store.states.size).toBe(0);
    expect(store.jobs).toEqual([]);
  });
});
