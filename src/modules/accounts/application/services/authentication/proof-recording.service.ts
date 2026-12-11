import type { Recorded } from '../../models/authentication/recorded.model.js';
import type { Refusal } from '../../models/authentication/refusal.model.js';

/**
 * Function recordedOrGone
 *
 * @description
 * Wraps what a `ProofRecorder` recorded, or answers `session.not-found` when it found the session
 * no longer open.
 *
 * @param {TResult | null} recorded - What the recorder returned.
 * @returns {Recorded<TResult> | Refusal} The wrapped result, or the refusal.
 */
export function recordedOrGone<TResult>(recorded: TResult | null): Recorded<TResult> | Refusal {
  return recorded === null ? { reason: 'session-not-found' } : { recorded };
}
