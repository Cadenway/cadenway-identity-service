import type { StatusMessageClearAfter } from '../../value-objects/status-message/status-message-clear-after.value-object.js';

/** Milliseconds in a minute. */
const MINUTE_MS: number = 60_000;

/** Milliseconds in a calendar day of UTC, the unit of the day numbers below. */
const DAY_MS: number = 86_400_000;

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
 * The number of the calendar day an instant falls on in a time zone: days since 1970-01-01 of the
 * local Gregorian date, so that two local dates compare as numbers.
 */
function localDayNumber(format: Intl.DateTimeFormat, instant: number): number {
  let year: number = 0;
  let month: number = 0;
  let day: number = 0;
  for (const part of format.formatToParts(instant)) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
  }
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/**
 * The start of the calendar day that follows the one an instant falls on in an IANA time zone:
 * the first instant whose local date is a later one. It is local midnight on an ordinary day, the
 * end of the gap when a change of offset skips midnight (America/Havana, America/Santiago), and
 * the first day that exists when the zone skipped a date. Found by bisection to the millisecond
 * over the local date, so it relies on the time zone database of the runtime only.
 *
 * @throws {RangeError} When the runtime does not know the time zone; the profile only stores ones
 * it knows.
 */
export function startOfNextDayIn(instant: Date, timeZone: string): Date {
  const format: Intl.DateTimeFormat = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
  const today: number = localDayNumber(format, instant.getTime());
  let before: number = instant.getTime();
  let after: number = before + SEARCH_SPAN_MS;
  if (localDayNumber(format, after) <= today) {
    throw new RangeError('The time zone has no next day within the search span.');
  }
  while (after - before > 1) {
    const middle: number = Math.floor((before + after) / 2);
    if (localDayNumber(format, middle) > today) after = middle;
    else before = middle;
  }
  return new Date(after);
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
