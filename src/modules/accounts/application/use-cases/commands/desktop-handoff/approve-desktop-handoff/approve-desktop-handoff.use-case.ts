import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { ProofRecorder } from '../../../../models/authentication/proof-recorder.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { Reauthenticate } from '../../authentication/reauthenticate/reauthenticate.use-case.js';
import type { ReauthenticateWithEmailCode } from '../../authentication/reauthenticate-with-email-code/reauthenticate-with-email-code.use-case.js';
import type { ApproveDesktopHandoffInput } from './approve-desktop-handoff.input.js';
import type { ApproveDesktopHandoffOutput } from './approve-desktop-handoff.output.js';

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
 * Class ApproveDesktopHandoff
 *
 * @description
 * Records a desktop sign-in handoff approval of a session for one `S256` challenge
 * (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals`, "Desktop sign-in handoff" of
 * the internal contract). The proof is checked exactly as `Reauthenticate` and
 * `ReauthenticateWithEmailCode` check it, with the same transactions, attempts, lockouts and
 * answers: the account's methods read under its lock, a two-step proof for an account with two-step
 * verification, `auth.reauthentication-required` with the methods for an account of the company SSO.
 * Instead of a window of recent authentication, the transaction that accepts the proof locks the
 * session revocation generation right after the account, then the session, deletes the approvals
 * of the session not used yet and stores the new one with the generation and the handoff epoch,
 * valid 5 minutes. An operation that advances the generation either commits first, and the proof is
 * checked against its effects, or after, and the approval carries the older generation.
 */
export class ApproveDesktopHandoff {
  // #region Properties
  /**
   * Property reauthenticate
   *
   * @description
   * The confirmation by password or authenticator code.
   *
   * @type {Reauthenticate}
   * @readonly
   */
  private readonly reauthenticate: Reauthenticate;

  /**
   * Property withEmailCode
   *
   * @description
   * The confirmation by email code.
   *
   * @type {ReauthenticateWithEmailCode}
   * @readonly
   */
  private readonly withEmailCode: ReauthenticateWithEmailCode;

  /**
   * Property sessions
   *
   * @description
   * The sessions and the revocation generation of the account.
   *
   * @type {AccountSessions}
   * @readonly
   */
  private readonly sessions: AccountSessions;

  /**
   * Property clock
   *
   * @description
   * The time of the confirmation.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;

  /**
   * Property epoch
   *
   * @description
   * The handoff epoch, `null` while the handoff is off.
   *
   * @type {number | null}
   * @readonly
   */
  private readonly epoch: number | null;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the confirmations, the sessions, the clock and the epoch.
   *
   * @param {Reauthenticate} reauthenticate - The confirmation by password or code.
   * @param {ReauthenticateWithEmailCode} withEmailCode - The confirmation by email code.
   * @param {AccountSessions} sessions - The sessions of the account.
   * @param {Clock} clock - The time of the confirmation.
   * @param {number | null} epoch - The handoff epoch.
   * @constructor
   */
  public constructor(
    reauthenticate: Reauthenticate,
    withEmailCode: ReauthenticateWithEmailCode,
    sessions: AccountSessions,
    clock: Clock,
    epoch: number | null,
  ) {
    this.reauthenticate = reauthenticate;
    this.withEmailCode = withEmailCode;
    this.sessions = sessions;
    this.clock = clock;
    this.epoch = epoch;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Confirms the proof and records the approval.
   *
   * @param {ApproveDesktopHandoffInput} input - The person, the session, the challenge and the proof.
   * @returns {Promise<ApproveDesktopHandoffOutput>} The approval.
   * @throws {AccountRefusal} The refusals of the re-authentication, or `desktop-handoff-disabled`.
   */
  public async execute(input: ApproveDesktopHandoffInput): Promise<ApproveDesktopHandoffOutput> {
    const epoch: number | null = this.epoch;
    if (epoch === null) {
      throw new AccountRefusal({ reason: 'desktop-handoff-disabled' });
    }
    const recorder: ProofRecorder<ApproveDesktopHandoffOutput> = this.recorderOf(
      input.codeChallenge,
      epoch,
    );
    if (input.emailCode !== null) {
      return this.withEmailCode.confirm(
        {
          actorUserId: input.actorUserId,
          sessionId: input.sessionId,
          emailCode: input.emailCode,
          code: input.code,
        },
        recorder,
      );
    }
    return this.reauthenticate.confirm(
      {
        actorUserId: input.actorUserId,
        sessionId: input.sessionId,
        password: input.password,
        code: input.code,
      },
      recorder,
    );
  }

  /**
   * Method recorderOf
   *
   * @description
   * The recorder of one confirmation: it locks the generation right after the account and, once
   * the proof passed, locks the session and replaces its approval.
   *
   * @param {string} codeChallenge - The challenge.
   * @param {number} epoch - The handoff epoch.
   * @returns {ProofRecorder<ApproveDesktopHandoffOutput>} The recorder.
   */
  private recorderOf(
    codeChallenge: string,
    epoch: number,
  ): ProofRecorder<ApproveDesktopHandoffOutput> {
    let generation: number | null = null;
    return {
      afterAccountLock: async (userId: string): Promise<void> => {
        generation = await this.sessions.lockRevocationGeneration(userId);
      },
      record: async (
        store: AccountsStore,
        userId: string,
        sessionId: string,
      ): Promise<ApproveDesktopHandoffOutput | null> => {
        if (generation === null) {
          throw new Error('A confirmation locks the account before it records the proof.');
        }
        if ((await this.sessions.describe(userId, sessionId, true)) === null) {
          return null;
        }
        const now: Date = this.clock.now();
        const expiresAt: Date = new Date(now.getTime() + APPROVAL_LIFETIME_MS);
        const approvalId: string = await store.desktopHandoffs.replaceApproval(
          { userId, sessionId, codeChallenge, revocationGeneration: generation, epoch, expiresAt },
          now,
        );
        return { approvalId, expiresAt };
      },
    };
  }
  // #endregion
}
