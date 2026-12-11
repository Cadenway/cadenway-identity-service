import type { ProofRecorder } from '../../models/authentication/proof-recorder.model.js';
import type { RecordedApproval } from '../../models/desktop-handoff/recorded-approval.model.js';
import type { AccountsStore } from '../../models/transactions/accounts-store.model.js';
import type { Clock } from '../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../ports/outbound/identity/sessions/account-sessions.port.js';

/**
 * Constant APPROVAL_LIFETIME_MS
 *
 * @description
 * How long an approval waits for its issue: 5 minutes.
 *
 * @type {number}
 */
const APPROVAL_LIFETIME_MS: number = 5 * 60_000;

/**
 * Function approvalRecorder
 *
 * @description
 * The recorder of one confirmation of a desktop sign-in handoff approval, whatever its proof: it
 * locks the session revocation generation right after the account and, once the proof passed,
 * locks the session and replaces its approval with one for the challenge, the generation and the
 * epoch, valid 5 minutes. An operation that advances the generation either commits first, and the
 * proof is checked against its effects, or after, and the approval carries the older generation.
 *
 * @param {AccountSessions} sessions - The sessions and the revocation generation of the account.
 * @param {Clock} clock - The time of the confirmation.
 * @param {string} codeChallenge - The challenge.
 * @param {number} epoch - The handoff epoch.
 * @returns {ProofRecorder<RecordedApproval>} The recorder.
 */
export function approvalRecorder(
  sessions: AccountSessions,
  clock: Clock,
  codeChallenge: string,
  epoch: number,
): ProofRecorder<RecordedApproval> {
  let generation: number | null = null;
  return {
    afterAccountLock: async (userId: string): Promise<void> => {
      generation = await sessions.lockRevocationGeneration(userId);
    },
    record: async (
      store: AccountsStore,
      userId: string,
      sessionId: string,
    ): Promise<RecordedApproval | null> => {
      if (generation === null) {
        throw new Error('A confirmation locks the account before it records the proof.');
      }
      if ((await sessions.describe(userId, sessionId, true)) === null) {
        return null;
      }
      const now: Date = clock.now();
      const expiresAt: Date = new Date(now.getTime() + APPROVAL_LIFETIME_MS);
      const approvalId: string = await store.desktopHandoffs.replaceApproval(
        { userId, sessionId, codeChallenge, revocationGeneration: generation, epoch, expiresAt },
        now,
      );
      return { approvalId, expiresAt };
    },
  };
}
