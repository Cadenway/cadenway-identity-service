/** Delay before the first check that background work of a deletion finished, in milliseconds. */
export const FIRST_RETRY_CHECK_MS: number = 60 * 60_000;

/** Longest delay between two attempts of background work of a deletion, in milliseconds. */
export const LONGEST_RETRY_DELAY_MS: number = 24 * 60 * 60_000;

/**
 * The delay before the check that follows attempt `attempt` (from 1) of unfinished background work
 * of a deletion (an erasure, a clearance of session contexts): two hours after the first, twice as
 * long after each, up to a day, so work that keeps failing is tried less and less often and never
 * holds back the rest (reviews of Cadenway/cadenway-identity-service#50).
 */
export function retryDelayMs(attempt: number): number {
  return Math.min(FIRST_RETRY_CHECK_MS * 2 ** Math.min(attempt, 16), LONGEST_RETRY_DELAY_MS);
}
