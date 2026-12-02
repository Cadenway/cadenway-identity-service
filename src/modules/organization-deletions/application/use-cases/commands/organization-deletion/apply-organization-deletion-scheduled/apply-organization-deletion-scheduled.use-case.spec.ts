import { beforeEach, describe, expect, it } from 'vitest';

import { ApplyOrganizationDeleted } from '../apply-organization-deleted/apply-organization-deleted.use-case.js';
import { ApplyOrganizationDeletionCancelled } from '../apply-organization-deletion-cancelled/apply-organization-deletion-cancelled.use-case.js';
import { InMemoryOrganizationDeletions } from '../organization-deletions.fixture.js';
import { ApplyOrganizationDeletionScheduled } from './apply-organization-deletion-scheduled.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const FIRST_DELETION = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f11';
const SECOND_DELETION = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f12';

describe('ApplyOrganizationDeletionScheduled', () => {
  let store: InMemoryOrganizationDeletions;
  let schedule: ApplyOrganizationDeletionScheduled;
  let cancel: ApplyOrganizationDeletionCancelled;

  beforeEach(() => {
    store = new InMemoryOrganizationDeletions();
    store.organizationId = ATELIER_NORD;
    schedule = new ApplyOrganizationDeletionScheduled(store, {
      now: () => new Date('2026-12-02T10:00:00Z'),
    });
    cancel = new ApplyOrganizationDeletionCancelled(store);
  });

  it('records the scheduling and enqueues the clearing of the session contexts once', async () => {
    const event = {
      organizationId: ATELIER_NORD,
      deletionId: FIRST_DELETION,
      deletionSequence: 1,
    };
    await schedule.execute(event);
    await schedule.execute(event);

    expect(store.states.get(ATELIER_NORD)).toMatchObject({
      status: 'scheduled',
      deletionSequence: 1,
    });
    expect(store.jobs).toEqual([
      { kind: 'session-clearance', organizationId: ATELIER_NORD, occurrence: FIRST_DELETION },
    ]);
  });

  it('clears the contexts for a scheduling arriving after its cancellation, without changing the state', async () => {
    await cancel.execute({ organizationId: ATELIER_NORD, deletionSequence: 2 });
    await schedule.execute({
      organizationId: ATELIER_NORD,
      deletionId: FIRST_DELETION,
      deletionSequence: 1,
    });

    expect(store.states.get(ATELIER_NORD)).toMatchObject({
      status: 'cancelled',
      deletionSequence: 2,
    });
    expect(store.jobs).toHaveLength(1);
  });

  it('clears the contexts again for each new deletion', async () => {
    await schedule.execute({
      organizationId: ATELIER_NORD,
      deletionId: FIRST_DELETION,
      deletionSequence: 1,
    });
    await cancel.execute({ organizationId: ATELIER_NORD, deletionSequence: 2 });
    await schedule.execute({
      organizationId: ATELIER_NORD,
      deletionId: SECOND_DELETION,
      deletionSequence: 3,
    });

    expect(store.states.get(ATELIER_NORD)).toMatchObject({
      status: 'scheduled',
      deletionSequence: 3,
    });
    expect(store.jobs.map((job) => job.occurrence)).toEqual([FIRST_DELETION, SECOND_DELETION]);
  });

  it('drops a scheduling of an organization deleted for good', async () => {
    await new ApplyOrganizationDeleted(
      store,
      { record: () => Promise.resolve() },
      { now: (): Date => new Date('2027-01-01T10:00:00Z') },
    ).execute({
      organizationId: ATELIER_NORD,
      deletionSequence: 3,
      deletedAt: new Date('2027-01-01T10:00:00Z'),
    });
    await schedule.execute({
      organizationId: ATELIER_NORD,
      deletionId: SECOND_DELETION,
      deletionSequence: 4,
    });

    expect(store.states.get(ATELIER_NORD)).toMatchObject({
      status: 'deleted',
      deletionSequence: 3,
    });
    expect(store.jobs.map((job) => job.kind)).toEqual(['erasure']);
  });
});
