import { beforeEach, describe, expect, it } from 'vitest';

import { ApplyOrganizationDeletionScheduled } from '../apply-organization-deletion-scheduled/apply-organization-deletion-scheduled.use-case.js';
import {
  FakeOrganizationContexts,
  InMemoryOrganizationDeletions,
} from '../organization-deletions.fixture.js';
import { ClearScheduledOrganizationSessions } from './clear-scheduled-organization-sessions.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const DELETION = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f11';

describe('ClearScheduledOrganizationSessions', () => {
  let store: InMemoryOrganizationDeletions;
  let acting: string[];
  let emitted: string[];
  let failAfter: number | null;
  let clear: ClearScheduledOrganizationSessions;
  const signal = new AbortController().signal;

  beforeEach(async () => {
    store = new InMemoryOrganizationDeletions();
    acting = Array.from({ length: 150 }, (_, index) => `session-${String(index)}`);
    emitted = [];
    failAfter = null;
    clear = new ClearScheduledOrganizationSessions(
      store,
      {
        endBatch: (): Promise<number> => Promise.reject(new Error('not a final deletion')),
        clearBatch: (
          _organizationId: string,
          _deletionId: string,
          limit: number,
        ): Promise<number> => {
          if (failAfter !== null && emitted.length >= failAfter) {
            failAfter = null;
            return Promise.reject(new Error('database unavailable'));
          }
          const batch = acting.splice(0, limit);
          emitted.push(...batch);
          return Promise.resolve(batch.length);
        },
      },
      { now: () => new Date('2026-12-02T10:01:00Z') },
      new FakeOrganizationContexts(store),
    );
    store.organizationId = ATELIER_NORD;
    await new ApplyOrganizationDeletionScheduled(store, {
      now: () => new Date('2026-12-02T10:00:00Z'),
    }).execute({
      organizationId: ATELIER_NORD,
      deletionId: DELETION,
      deletionSequence: 1,
    });
    store.organizationId = null;
  });

  it('clears every session of the deletion once, then does nothing for a job delivered again', async () => {
    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION }, signal),
    ).resolves.toBe(150);
    acting.push('session-chosen-after-cancellation');

    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION }, signal),
    ).resolves.toBe(0);
    expect(emitted).toHaveLength(150);
    expect(new Set(emitted).size).toBe(150);
  });

  it('continues after a failure without clearing a session twice', async () => {
    failAfter = 100;

    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION }, signal),
    ).rejects.toThrow('database unavailable');
    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION }, signal),
    ).resolves.toBe(50);

    expect(new Set(emitted).size).toBe(150);
    expect(emitted).toHaveLength(150);
  });

  it('does nothing for a deletion whose clearance was never recorded', async () => {
    await expect(
      clear.execute(
        { organizationId: ATELIER_NORD, deletionId: '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f99' },
        signal,
      ),
    ).resolves.toBe(0);
    expect(emitted).toHaveLength(0);
  });
});
