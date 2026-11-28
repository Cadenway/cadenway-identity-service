import type { StatusMessageClearAfter } from '../../value-objects/status-message/status-message-clear-after.value-object.js';

/** Milliseconds in a minute. */
const MINUTE_MS: number = 60_000;

/** Milliseconds in a calendar day of UTC, the unit of the day numbers below. */
const DAY_MS: number = 86_400_000;

/** Milliseconds in an hour, the step at which the offset of the time zone is sampled. */
const HOUR_MS: number = 3_600_000;

/**
 * How far the start of the next local day can be from an instant: a day of a time zone lasts at
 * most about 25 hours, and a zone that skipped a date (Pacific/Apia on 2011-12-30) moves the next
 * day closer, never further, so three days always holds it.
 */
const SEARCH_SPAN_MS: number = 3 * DAY_MS;

/** Elapsed time after the save of each fixed choice of "Effacer après". */
const FIXED_DELAYS_MS: Readonly<Record<'30-minutes' | '1-hour' | '4-hours', number>> = {
  '30-minutes': 30 * MINUTE_MS,
  '1-hour': 60 * MINUTE_MS,
  '4-hours': 240 * MINUTE_MS,
};

/**
 * The offset of a time zone at an instant, in milliseconds: its local wall clock read as if it were
 * UTC, minus the instant.
 */
function offsetAt(format: Intl.DateTimeFormat, instant: number): number {
  const fields: Record<string, number> = {};
  for (const part of format.formatToParts(instant)) {
    if (part.type !== 'literal') fields[part.type] = Number(part.value);
  }
  const wall: number = Date.UTC(
    fields.year ?? 0,
    (fields.month ?? 1) - 1,
    fields.day ?? 1,
    fields.hour ?? 0,
    fields.minute ?? 0,
    fields.second ?? 0,
  );
  const milliseconds: number = ((instant % 1000) + 1000) % 1000;
  return wall - (instant - milliseconds);
}

/**
 * The first instant after `from`, and not after `to`, at which the offset is no longer `offset`, or
 * `to` when it stays the same. The offset is sampled every hour and a change is located by
 * bisection to the millisecond; two changes less than an hour apart that come back to the same
 * offset are not seen, which no time zone of the database does around a midnight.
 */
function offsetChangeAfter(
  format: Intl.DateTimeFormat,
  from: number,
  offset: number,
  to: number,
): number {
  let probe: number = from;
  while (probe < to) {
    const next: number = Math.min(probe + HOUR_MS, to);
    if (offsetAt(format, next) !== offset) {
      let before: number = probe;
      let after: number = next;
      while (after - before > 1) {
        const middle: number = Math.floor((before + after) / 2);
        if (offsetAt(format, middle) === offset) before = middle;
        else after = middle;
      }
      return after;
    }
    probe = next;
  }
  return to;
}

/**
 * The start of the calendar day that follows the one an instant falls on in an IANA time zone:
 * the first instant whose local date is a later one. It is local midnight on an ordinary day, the
 * end of the gap when a change of offset skips midnight (America/Havana, America/Santiago), the
 * first day that exists when the zone skipped a date (Pacific/Apia), and the first midnight even
 * when the clock is then set back into the current date (America/Goose_Bay on 2010-11-07, whose
 * new day lasted one minute before 23:01 of the day before came again).
 *
 * The span is cut into segments of constant offset. Within one, the wall clock only moves forward,
 * so its first instant with a later date is its local midnight or its own start; the first
 * segment that holds one gives the answer. The offsets are probed only up to that candidate, and
 * the candidate is computed again when the offset changes at or before it, so an ordinary day
 * samples the hours until its midnight, never the whole span, which matters under the account
 * lock. It relies on the time zone database of the runtime only.
 *
 * @throws {RangeError} When the runtime does not know the time zone; the profile only stores ones
 * it knows.
 */
export function startOfNextDayIn(instant: Date, timeZone: string): Date {
  const format: Intl.DateTimeFormat = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const from: number = instant.getTime();
  const limit: number = from + SEARCH_SPAN_MS;
  let offset: number = offsetAt(format, from);
  const nextMidnightWall: number = (Math.floor((from + offset) / DAY_MS) + 1) * DAY_MS;
  let segmentStart: number = from;
  while (segmentStart < limit) {
    const candidate: number = Math.max(segmentStart, nextMidnightWall - offset);
    if (candidate >= limit) break;
    // Only the offsets up to the candidate matter: without a change by then, it is the answer.
    const segmentEnd: number = offsetChangeAfter(format, segmentStart, offset, candidate + 1);
    if (segmentEnd > candidate) return new Date(candidate);
    segmentStart = segmentEnd;
    offset = offsetAt(format, segmentStart);
  }
  throw new RangeError('The time zone has no next day within the search span.');
}

/**
 * Computes `clearsAt` from the "Effacer après" choice of a save (`StatusMessageClearAfter` of
 * `@cadenway/contracts`): 30 minutes, 1 hour or 4 hours of elapsed time after the save, the start of
 * the next calendar day in the time zone of the profile for `today` ("Aujourd’hui", the end of the
 * current day there), or `null` for `never` ("Jamais"). The save instant is the service clock read
 * once for the request.
 *
 * @throws {RangeError} For `today`, when the runtime does not know the time zone.
 */
export function clearsAtOf(
  clearAfter: StatusMessageClearAfter,
  savedAt: Date,
  timeZone: string,
): Date | null {
  switch (clearAfter) {
    case 'never':
      return null;
    case 'today':
      return startOfNextDayIn(savedAt, timeZone);
    default:
      return new Date(savedAt.getTime() + FIXED_DELAYS_MS[clearAfter]);
  }
}
