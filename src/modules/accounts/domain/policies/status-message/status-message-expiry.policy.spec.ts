import { fc, test } from '@fast-check/vitest';
import { describe, expect, it, vi } from 'vitest';

import { clearsAtOf, startOfNextDayIn } from './status-message-expiry.policy.js';

/** When Camille Martin, of Atelier Nord, saves her status before the Sprint 14 review. */
const SAVED_AT: Date = new Date('2026-11-24T09:00:00Z');

/** The local calendar date of an instant in a time zone, as `YYYY-MM-DD`. */
function localDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** The local wall clock of an instant in a time zone, as `HH:MM`. */
function localTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

describe('clearsAtOf', () => {
  it.each([
    ['30-minutes', '2026-11-24T09:30:00.000Z'],
    ['1-hour', '2026-11-24T10:00:00.000Z'],
    ['4-hours', '2026-11-24T13:00:00.000Z'],
  ] as const)('clears %s of elapsed time after the save', (clearAfter, clearsAt) => {
    expect(clearsAtOf(clearAfter, SAVED_AT, 'Europe/Paris')?.toISOString()).toBe(clearsAt);
  });

  it('counts the fixed delays in elapsed time across a change of offset', () => {
    // Europe/Paris goes from 03:00 CEST back to 02:00 CET on 2026-10-25 at 01:00Z.
    expect(
      clearsAtOf('4-hours', new Date('2026-10-24T23:30:00Z'), 'Europe/Paris')?.toISOString(),
    ).toBe('2026-10-25T03:30:00.000Z');
  });

  it('never clears a message saved with never', () => {
    expect(clearsAtOf('never', SAVED_AT, 'Europe/Paris')).toBeNull();
  });

  it('clears a message of today at the start of the next day in the time zone of the profile', () => {
    expect(clearsAtOf('today', SAVED_AT, 'Europe/Paris')?.toISOString()).toBe(
      '2026-11-24T23:00:00.000Z',
    );
    expect(clearsAtOf('today', SAVED_AT, 'America/Montreal')?.toISOString()).toBe(
      '2026-11-25T05:00:00.000Z',
    );
    expect(clearsAtOf('today', SAVED_AT, 'UTC')?.toISOString()).toBe('2026-11-25T00:00:00.000Z');
  });
});

describe('startOfNextDayIn', () => {
  it('takes the local date, not the UTC one, to name today', () => {
    // 23:30Z on 2026-11-24 is already 2026-11-25 in Paris and still 2026-11-24 in Montreal.
    const lateEvening: Date = new Date('2026-11-24T23:30:00Z');

    expect(startOfNextDayIn(lateEvening, 'Europe/Paris').toISOString()).toBe(
      '2026-11-25T23:00:00.000Z',
    );
    expect(startOfNextDayIn(lateEvening, 'America/Montreal').toISOString()).toBe(
      '2026-11-25T05:00:00.000Z',
    );
  });

  it('follows half-hour and fourteen-hour offsets', () => {
    expect(startOfNextDayIn(SAVED_AT, 'Asia/Kolkata').toISOString()).toBe(
      '2026-11-24T18:30:00.000Z',
    );
    expect(startOfNextDayIn(SAVED_AT, 'Pacific/Kiritimati').toISOString()).toBe(
      '2026-11-24T10:00:00.000Z',
    );
  });

  it('ends a 23-hour day of the start of summer time at the next midnight', () => {
    // Europe/Paris skips 02:00 to 03:00 on 2026-03-29: that day lasts 23 hours.
    expect(startOfNextDayIn(new Date('2026-03-28T23:30:00Z'), 'Europe/Paris').toISOString()).toBe(
      '2026-03-29T22:00:00.000Z',
    );
    expect(startOfNextDayIn(new Date('2026-03-28T12:00:00Z'), 'Europe/Paris').toISOString()).toBe(
      '2026-03-28T23:00:00.000Z',
    );
  });

  it('ends a 25-hour day of the end of summer time at the next midnight', () => {
    // Europe/Paris repeats 02:00 to 03:00 on 2026-10-25: that day lasts 25 hours.
    expect(startOfNextDayIn(new Date('2026-10-24T22:30:00Z'), 'Europe/Paris').toISOString()).toBe(
      '2026-10-25T23:00:00.000Z',
    );
  });

  it('starts the next day at the end of the gap when the change of offset skips midnight', () => {
    // America/Havana goes from 00:00 CST to 01:00 CDT on 2026-03-08: that day has no midnight.
    const next: Date = startOfNextDayIn(new Date('2026-03-07T17:00:00Z'), 'America/Havana');

    expect(next.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(localDate(next, 'America/Havana')).toBe('2026-03-08');
    expect(localTime(next, 'America/Havana')).toBe('01:00');
  });

  it('starts the next day at its first midnight even when the clock is set back into today', () => {
    // America/Goose_Bay reached 2010-11-07 00:00 at 03:00Z, then went from 00:01 back to 23:01 of
    // 2010-11-06 at 03:01Z, and reached 2010-11-07 00:00 again at 04:00Z.
    const next: Date = startOfNextDayIn(new Date('2010-11-06T15:00:00Z'), 'America/Goose_Bay');

    expect(next.toISOString()).toBe('2010-11-07T03:00:00.000Z');
    expect(localDate(next, 'America/Goose_Bay')).toBe('2010-11-07');
    expect(localDate(new Date('2010-11-07T03:01:00Z'), 'America/Goose_Bay')).toBe('2010-11-06');
  });

  it('starts the next day that exists when the time zone skipped a date', () => {
    // Pacific/Apia went from 2011-12-29 23:59:59 straight to 2011-12-31 00:00.
    expect(startOfNextDayIn(new Date('2011-12-29T22:00:00Z'), 'Pacific/Apia').toISOString()).toBe(
      '2011-12-30T10:00:00.000Z',
    );
  });

  it('probes the offsets of an ordinary day only up to its midnight', () => {
    const formatToParts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    try {
      // 14 hours before midnight in Paris: one probe per hour and one at the candidate.
      expect(startOfNextDayIn(SAVED_AT, 'Europe/Paris').toISOString()).toBe(
        '2026-11-24T23:00:00.000Z',
      );
      expect(formatToParts.mock.calls.length).toBeLessThanOrEqual(17);
    } finally {
      formatToParts.mockRestore();
    }
  });

  it('refuses a time zone the runtime does not know', () => {
    expect(() => startOfNextDayIn(SAVED_AT, 'Europe/Atlantis')).toThrow(RangeError);
  });

  test.prop(
    [
      fc.date({
        min: new Date('2000-01-01T00:00:00Z'),
        max: new Date('2040-12-31T00:00:00Z'),
        noInvalidDate: true,
      }),
      fc.constantFrom(
        'Europe/Paris',
        'America/Montreal',
        'America/Havana',
        'America/Goose_Bay',
        'America/Santiago',
        'Asia/Kolkata',
        'Australia/Lord_Howe',
        'Pacific/Chatham',
        'UTC',
      ),
    ],
    { numRuns: 200 },
  )(
    'is the first instant of a later local date, within 26 hours',
    (instant: Date, timeZone: string) => {
      const next: Date = startOfNextDayIn(instant, timeZone);
      const today: string = localDate(instant, timeZone);

      expect(next.getTime()).toBeGreaterThan(instant.getTime());
      expect(next.getTime() - instant.getTime()).toBeLessThanOrEqual(26 * 3_600_000);
      expect(localDate(next, timeZone) > today).toBe(true);
      expect(localDate(new Date(next.getTime() - 1), timeZone)).toBe(today);
      for (let probe = instant.getTime(); probe < next.getTime(); probe += 10 * 60_000) {
        expect(localDate(new Date(probe), timeZone) > today).toBe(false);
      }
    },
  );
});
