import { beforeEach, describe, expect, it } from 'vitest';

import type { DeletedOrganizations } from '../../../../ports/outbound/organization/organization-deletion/deleted-organizations.port.js';
import { ApplyOrganizationDeletionScheduled } from '../apply-organization-deletion-scheduled/apply-organization-deletion-scheduled.use-case.js';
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
const HOUR = 60 * 60_000;

describe('RecoverDeletedOrganizations', () => {
  let store: InMemoryOrganizationDeletions;
  let exported: FakeDeletedOrganizations;
  let recovery: InMemoryDeletionRecovery;
  let tombstones: string[];
  let now: Date;
  let recover: RecoverDeletedOrganizations;
  const signal = new AbortController().signal;

  /** Builds the recovery over an export. */
  function recoveryOver(source: DeletedOrganizations): RecoverDeletedOrganizations {
    const clock = { now: (): Date => now };
    return new RecoverDeletedOrganizations(
      source,
      recovery,
      new ApplyOrganizationDeleted(
        store,
        {
          record: (organizationId: string): Promise<void> => {
            tombstones.push(organizationId);
            return Promise.resolve();
          },
        },
        clock,
      ),
      store,
      new FakeOrganizationContexts(store),
      clock,
    );
  }

  /** The erasure jobs enqueued again by the recovery, by organization. */
  function retries(): string[] {
    return store.jobs
      .filter((job) => job.occurrence.startsWith('retry:'))
      .map((job) => `${job.organizationId}/${job.occurrence}`);
  }

  beforeEach(() => {
    store = new InMemoryOrganizationDeletions();
    exported = new FakeDeletedOrganizations();
    recovery = new InMemoryDeletionRecovery(store);
    tombstones = [];
    now = new Date('2027-01-02T12:00:00Z');
    recover = recoveryOver(exported);
    exported.pages.set('start', {
      items: [
        { organizationId: STUDIO_PIVOT, deletedAt: new Date('2026-11-20T03:00:00Z') },
        { organizationId: ATELIER_NORD, deletedAt: new Date('2027-01-02T11:00:00Z') },
      ],
      nextCursor: 'after-atelier-nord',
    });
    exported.pages.set('after-atelier-nord', {
      items: [{ organizationId: STUDIO_SUD, deletedAt: new Date('2027-01-02T11:10:00Z') }],
      nextCursor: null,
    });
  });

  it('applies every missed deletion in its organization and keeps the cursor of the last page', async () => {
    await expect(recover.execute(signal)).resolves.toEqual({
      resumed: 0,
      clearancesResumed: 0,
      read: 3,
      scanned: 3,
      restarted: false,
    });

    expect(tombstones).toEqual([STUDIO_PIVOT, ATELIER_NORD, STUDIO_SUD]);
    expect(store.jobs.map((job) => `${job.organizationId}/${job.occurrence}`)).toEqual([
      `${STUDIO_PIVOT}/erasure`,
      `${ATELIER_NORD}/erasure`,
      `${STUDIO_SUD}/erasure`,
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

  it('starts again from the first page when organization-service refuses the stored cursor', async () => {
    recovery.cursor = 'from-another-release';
    exported.rejected.add('from-another-release');

    await expect(recover.execute(signal)).resolves.toMatchObject({ read: 3, restarted: true });
    expect(exported.reads).toEqual([
      'from-another-release',
      null,
      'after-atelier-nord',
      null,
      'after-atelier-nord',
    ]);
    expect(recovery.cursor).toBe('after-atelier-nord');
  });

  it('finds once a day, with a full scan, a tombstone that appeared behind the saved cursor', async () => {
    await recover.execute(signal);
    const late = { organizationId: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b44', deletedAt: now };
    exported.pages.set('start', {
      items: [...(exported.pages.get('start')?.items ?? []), late],
      nextCursor: 'after-atelier-nord',
    });

    now = new Date(now.getTime() + HOUR);
    await expect(recover.execute(signal)).resolves.toMatchObject({ read: 1, scanned: 0 });
    expect(tombstones).not.toContain(late.organizationId);

    now = new Date(now.getTime() + 24 * HOUR);
    await expect(recover.execute(signal)).resolves.toMatchObject({ scanned: 4 });
    expect(tombstones).toContain(late.organizationId);
    expect(recovery.lastFullScanAt).toEqual(now);
  });

  it('resumes an interrupted full scan from its checkpoint', async () => {
    let failSecondPage = true;
    const flaky = new FakeDeletedOrganizations();
    flaky.pages.set('start', exported.pages.get('start') ?? { items: [], nextCursor: null });
    flaky.pages.set('after-atelier-nord', { items: [], nextCursor: null });
    const page = flaky.page.bind(flaky);
    recovery.cursor = 'after-atelier-nord';
    recovery.lastFullScanAt = new Date(now.getTime() - 25 * HOUR);
    const interrupted = recoveryOver({
      page: (cursor: string | null) => {
        if (cursor === 'after-atelier-nord' && recovery.scanStartedAt !== null && failSecondPage) {
          failSecondPage = false;
          return Promise.reject(new Error('unavailable'));
        }
        return page(cursor);
      },
    });

    await expect(interrupted.execute(signal)).rejects.toThrow('unavailable');
    expect(recovery.scanStartedAt).toEqual(now);
    expect(recovery.scanCursor).toBe('after-atelier-nord');
    flaky.reads.length = 0;

    await expect(interrupted.execute(signal)).resolves.toMatchObject({ scanned: 0 });
    expect(flaky.reads).toEqual(['after-atelier-nord', 'after-atelier-nord']);
    expect(recovery.scanStartedAt).toBeNull();
    expect(recovery.lastFullScanAt).toEqual(now);
  });

  it('enqueues again, with a key per attempt, a clearance still pending an hour later, unless deleted', async () => {
    const deletionId = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f11';
    const later = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f12';
    for (const [organizationId, deletion] of [
      [STUDIO_SUD, deletionId],
      [STUDIO_PIVOT, later],
    ] as const) {
      store.organizationId = organizationId;
      await new ApplyOrganizationDeletionScheduled(store, { now: () => now }).execute({
        organizationId,
        deletionId: deletion,
        deletionSequence: 1,
      });
    }
    store.organizationId = null;
    exported.pages.clear();
    exported.pages.set('start', {
      items: [{ organizationId: STUDIO_PIVOT, deletedAt: now }],
      nextCursor: null,
    });
    await recover.execute(signal);

    now = new Date(now.getTime() + HOUR);
    await expect(recover.execute(signal)).resolves.toMatchObject({ clearancesResumed: 1 });
    now = new Date(now.getTime() + HOUR);
    await expect(recover.execute(signal)).resolves.toMatchObject({ clearancesResumed: 0 });
    now = new Date(now.getTime() + HOUR);
    await expect(recover.execute(signal)).resolves.toMatchObject({ clearancesResumed: 1 });

    expect(
      store.jobs
        .filter((job) => job.kind === 'session-clearance')
        .map((job) => `${job.organizationId}/${job.occurrence}`),
    ).toEqual([
      `${STUDIO_SUD}/${deletionId}`,
      `${STUDIO_PIVOT}/${later}`,
      `${STUDIO_SUD}/clearance:${deletionId}:attempt:1`,
      `${STUDIO_SUD}/clearance:${deletionId}:attempt:2`,
    ]);
  });

  it('enqueues the unfinished erasures again even while the export is unavailable', async () => {
    await recover.execute(signal);
    now = new Date(now.getTime() + HOUR);
    const unavailable = recoveryOver({ page: () => Promise.reject(new Error('unavailable')) });

    await expect(unavailable.execute(signal)).rejects.toThrow('unavailable');

    expect(retries()).toEqual([
      `${STUDIO_PIVOT}/retry:1`,
      `${ATELIER_NORD}/retry:1`,
      `${STUDIO_SUD}/retry:1`,
    ]);
    expect(recovery.cursor).toBe('after-atelier-nord');
  });

  it('backs off an erasure that keeps failing without holding back the others', async () => {
    await recover.execute(signal);
    now = new Date(now.getTime() + HOUR);
    await recover.execute(signal);
    for (const organizationId of [ATELIER_NORD, STUDIO_SUD]) {
      const state = store.states.get(organizationId);
      if (state !== undefined) {
        store.states.set(organizationId, { ...state, erasedAt: now, nextErasureAt: null });
      }
    }
    // Studio Pivot keeps failing: its next attempt is two hours later, then four.
    now = new Date(now.getTime() + HOUR);
    await recover.execute(signal);
    expect(retries()).toHaveLength(3);

    now = new Date(now.getTime() + HOUR);
    await recover.execute(signal);
    expect(retries()).toEqual([
      `${STUDIO_PIVOT}/retry:1`,
      `${ATELIER_NORD}/retry:1`,
      `${STUDIO_SUD}/retry:1`,
      `${STUDIO_PIVOT}/retry:2`,
    ]);
    expect(store.states.get(STUDIO_PIVOT)?.erasureAttempts).toBe(2);
  });
});
