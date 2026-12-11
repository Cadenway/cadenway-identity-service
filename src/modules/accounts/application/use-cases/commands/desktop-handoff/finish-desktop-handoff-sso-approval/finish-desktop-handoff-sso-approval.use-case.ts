import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { FlowProofRecorder } from '../../../../models/authentication/flow-proof-recorder.model.js';
import type { ProofRecorder } from '../../../../models/authentication/proof-recorder.model.js';
import type { ApprovalFlowTerms } from '../../../../models/desktop-handoff/approval-flow-terms.model.js';
import type { RecordedApproval } from '../../../../models/desktop-handoff/recorded-approval.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import { approvalRecorder } from '../../../../services/desktop-handoff/approval-recording.service.js';
import type { FinishSsoReauthentication } from '../../federated-sign-in/finish-sso-reauthentication/finish-sso-reauthentication.use-case.js';
import type { FinishDesktopHandoffSsoApprovalInput } from './finish-desktop-handoff-sso-approval.input.js';

/**
 * Class FinishDesktopHandoffSsoApproval
 *
 * @description
 * Redeems the receipt of a company SSO flow that approves one desktop sign-in handoff and records
 * the approval (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso/finish`).
 * The receipt is consumed once, on every outcome, and checked as `FinishSsoReauthentication`
 * checks it, in the same transactions, order and answers, by its instance on the desktop approval
 * flows, which finds no re-authentication flow; a flow of another handoff epoch answers
 * `auth.sso-reauthentication-expired`. Instead of a window, the transaction that accepts the proof
 * locks the session revocation generation right after the account, then the session, and records
 * the approval of the challenge of the flow, as `ApproveDesktopHandoff` does.
 */
export class FinishDesktopHandoffSsoApproval {
  // #region Properties
  /**
   * Property finish
   *
   * @description
   * The finish of a company SSO flow, on the desktop approval flows.
   *
   * @type {FinishSsoReauthentication}
   * @readonly
   */
  private readonly finish: FinishSsoReauthentication;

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
   * Takes the finish, the sessions, the clock and the epoch.
   *
   * @param {FinishSsoReauthentication} finish - The finish, on the desktop approval flows.
   * @param {AccountSessions} sessions - The sessions of the account.
   * @param {Clock} clock - The time of the confirmation.
   * @param {number | null} epoch - The handoff epoch.
   * @constructor
   */
  public constructor(
    finish: FinishSsoReauthentication,
    sessions: AccountSessions,
    clock: Clock,
    epoch: number | null,
  ) {
    this.finish = finish;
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
   * Redeems the receipt and records the approval.
   *
   * @param {FinishDesktopHandoffSsoApprovalInput} input - The person, the session, the receipt and
   * the optional authenticator code.
   * @returns {Promise<RecordedApproval>} The approval.
   * @throws {AccountRefusal} The refusals of `FinishSsoReauthentication`, or
   * `desktop-handoff-disabled`.
   * @throws {MembershipUnverifiable} When the membership of the bound link cannot be read.
   */
  public execute(input: FinishDesktopHandoffSsoApprovalInput): Promise<RecordedApproval> {
    const epoch: number | null = this.epoch;
    if (epoch === null) {
      return Promise.reject(new AccountRefusal({ reason: 'desktop-handoff-disabled' }));
    }
    return this.finish.finish(
      {
        actorUserId: input.actorUserId,
        sessionId: input.sessionId,
        receipt: input.receipt,
        code: input.code,
      },
      this.recorderOf(epoch),
    );
  }

  /**
   * Method recorderOf
   *
   * @description
   * The recorder of one finish: it accepts a desktop approval flow of the epoch only, and records
   * the approval of its challenge.
   *
   * @param {number} epoch - The handoff epoch.
   * @returns {FlowProofRecorder<RecordedApproval>} The recorder.
   */
  private recorderOf(epoch: number): FlowProofRecorder<RecordedApproval> {
    let accepted: ProofRecorder<RecordedApproval> | null = null;
    const recorder = (): ProofRecorder<RecordedApproval> => {
      if (accepted === null) {
        throw new Error('A finish accepts the flow of its receipt before it records the proof.');
      }
      return accepted;
    };
    return {
      // A finish superseded by a newer start of the session never replaces the newer approval.
      requiresKeptFlow: true,
      accepts: (approval: ApprovalFlowTerms | undefined): boolean => {
        if (approval?.epoch !== epoch) {
          return false;
        }
        accepted = approvalRecorder(this.sessions, this.clock, approval.codeChallenge, epoch);
        return true;
      },
      afterAccountLock: (userId: string): Promise<void> => recorder().afterAccountLock(userId),
      record: (store, userId, sessionId, method): Promise<RecordedApproval | null> =>
        recorder().record(store, userId, sessionId, method),
    };
  }
  // #endregion
}
