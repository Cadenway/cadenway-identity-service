import { describe, expect, it } from 'vitest';

import { InvalidOrganizationDeletionError } from '../../errors/organization-deletion/invalid-organization-deletion.error.js';
import { OrganizationDeletion } from './organization-deletion.aggregate.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const DELETED_AT = new Date('2027-01-01T10:00:00Z');

describe('OrganizationDeletion', () => {
  it('applies a scheduling, then its cancellation, by their sequences', () => {
    const scheduled = OrganizationDeletion.start(ATELIER_NORD).applyScheduled(1);
    const cancelled = scheduled.applyCancelled(2);

    expect(scheduled.snapshot).toMatchObject({ status: 'scheduled', deletionSequence: 1 });
    expect(cancelled.snapshot).toMatchObject({ status: 'cancelled', deletionSequence: 2 });
  });

  it('ignores a scheduling that arrives after its own cancellation', () => {
    const cancelled = OrganizationDeletion.start(ATELIER_NORD).applyCancelled(2);

    expect(cancelled.applyScheduled(1)).toBe(cancelled);
    expect(cancelled.snapshot).toMatchObject({ status: 'cancelled', deletionSequence: 2 });
  });

  it('ignores the cancellation of a deletion arriving after the scheduling of a newer one', () => {
    const rescheduled = OrganizationDeletion.start(ATELIER_NORD).applyScheduled(3);

    expect(rescheduled.applyCancelled(2)).toBe(rescheduled);
  });

  it('lets the final deletion win whatever was applied, and drops every later transition', () => {
    const deleted = OrganizationDeletion.start(ATELIER_NORD)
      .applyCancelled(4)
      .applyDeleted(3, DELETED_AT, DELETED_AT);

    expect(deleted.isDeleted).toBe(true);
    expect(deleted.snapshot).toMatchObject({
      status: 'deleted',
      deletionSequence: 4,
      deletedAt: DELETED_AT,
    });
    expect(deleted.applyScheduled(9)).toBe(deleted);
    expect(deleted.applyCancelled(10)).toBe(deleted);
    expect(deleted.applyDeleted(11, new Date('2027-02-01T00:00:00Z'), DELETED_AT)).toBe(deleted);
  });

  it('accepts a final deletion from the export, which carries no sequence', () => {
    const deleted = OrganizationDeletion.start(ATELIER_NORD).applyDeleted(
      null,
      DELETED_AT,
      DELETED_AT,
    );

    expect(deleted.snapshot).toMatchObject({ status: 'deleted', deletionSequence: 0 });
  });

  it('records the erasure of a deleted organization once', () => {
    const deleted = OrganizationDeletion.start(ATELIER_NORD).applyDeleted(
      3,
      DELETED_AT,
      DELETED_AT,
    );
    const erased = deleted.markErased(new Date('2027-01-01T10:05:00Z'));

    expect(erased.snapshot.erasedAt).toEqual(new Date('2027-01-01T10:05:00Z'));
    expect(erased.markErased(new Date('2027-01-02T00:00:00Z'))).toBe(erased);
    expect(() => OrganizationDeletion.start(ATELIER_NORD).markErased(DELETED_AT)).toThrow(
      InvalidOrganizationDeletionError,
    );
  });

  it('checks an unfinished erasure an hour after the deletion, then backs off up to a day', () => {
    let deleted = OrganizationDeletion.start(ATELIER_NORD).applyDeleted(3, DELETED_AT, DELETED_AT);
    const hour = 60 * 60_000;

    expect(deleted.isErasureDueAt(new Date(DELETED_AT.getTime() + hour - 1))).toBe(false);
    expect(deleted.isErasureDueAt(new Date(DELETED_AT.getTime() + hour))).toBe(true);
    const delays: number[] = [];
    let now = new Date(DELETED_AT.getTime() + hour);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      deleted = deleted.retryErasure(now);
      const next = deleted.snapshot.nextErasureAt ?? now;
      delays.push((next.getTime() - now.getTime()) / hour);
      now = next;
    }
    expect(delays).toEqual([2, 4, 8, 16, 24, 24]);
    expect(deleted.snapshot.erasureAttempts).toBe(6);
    expect(deleted.markErased(now).isErasureDueAt(new Date(now.getTime() + 10 * hour))).toBe(false);
  });

  it('refuses a sequence that is not a positive integer', () => {
    const start = OrganizationDeletion.start(ATELIER_NORD);
    for (const sequence of [0, -1, 1.5]) {
      expect(() => start.applyScheduled(sequence)).toThrow(InvalidOrganizationDeletionError);
    }
  });

  it('refuses a stored state whose status and tombstone disagree', () => {
    expect(() =>
      OrganizationDeletion.restore({
        organizationId: ATELIER_NORD,
        status: 'scheduled',
        deletionSequence: 1,
        deletedAt: DELETED_AT,
        erasedAt: null,
        erasureAttempts: 0,
        nextErasureAt: null,
      }),
    ).toThrow(InvalidOrganizationDeletionError);
  });
});
