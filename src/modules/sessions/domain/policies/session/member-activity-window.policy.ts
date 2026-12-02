/**
 * Constant MEMBER_ACTIVITY_WINDOW_MINUTES
 *
 * @description
 * The length of a window of member activity: identity-service records the activity of a
 * membership at most once per five-minute UTC window ("Member activity" of
 * `openapi/internal/identity-service.yaml`, "Throttle" of `user.activity-recorded.v1` in
 * `asyncapi/identity-service.yaml`). Windows start at a multiple of five minutes from the Unix
 * epoch, so `hh:m0:00Z` or `hh:m5:00Z`.
 *
 * @type {number}
 */
export const MEMBER_ACTIVITY_WINDOW_MINUTES: number = 5;

/**
 * Function memberActivityWindowOf
 *
 * @description
 * The start of the five-minute UTC window that holds an instant: the `lastActiveAt` of
 * `user.activity-recorded.v1`, never later than the instant itself.
 *
 * @param {Date} instant - The instant of the activity.
 * @returns {Date} The start of its window.
 */
export function memberActivityWindowOf(instant: Date): Date {
  const length: number = MEMBER_ACTIVITY_WINDOW_MINUTES * 60_000;
  return new Date(Math.floor(instant.getTime() / length) * length);
}
