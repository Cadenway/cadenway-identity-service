import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { StartSsoReauthentication } from '../../federated-sign-in/start-sso-reauthentication/start-sso-reauthentication.use-case.js';
import type { StartSocialSignInOutput } from '../../federated-sign-in/start-social-sign-in/start-social-sign-in.output.js';
import type { StartDesktopHandoffSsoApprovalInput } from './start-desktop-handoff-sso-approval.input.js';

/**
 * Class StartDesktopHandoffSsoApproval
 *
 * @description
 * Starts the company SSO flow that approves one desktop sign-in handoff
 * (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso`), with the selection of
 * the link, the checks, the answers and the order of the starts of `StartSsoReauthentication`,
 * whose instance here stores its flows in `desktop_handoff_sso_flows`: the flow keeps the
 * challenge and the handoff epoch, replaces the previous desktop approval flow of the session only
 * and is ordered by `attemptSequence` against those flows only. It stores no approval and opens no
 * window.
 */
export class StartDesktopHandoffSsoApproval {
  // #region Properties
  /**
   * Property start
   *
   * @description
   * The start of a company SSO flow, on the desktop approval flows.
   *
   * @type {StartSsoReauthentication}
   * @readonly
   */
  private readonly start: StartSsoReauthentication;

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
   * Takes the start and the epoch.
   *
   * @param {StartSsoReauthentication} start - The start, on the desktop approval flows.
   * @param {number | null} epoch - The handoff epoch.
   * @constructor
   */
  public constructor(start: StartSsoReauthentication, epoch: number | null) {
    this.start = start;
    this.epoch = epoch;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Starts the flow for the challenge and the current epoch.
   *
   * @param {StartDesktopHandoffSsoApprovalInput} input - The person, the session, the challenge
   * and the optional `attemptSequence`.
   * @returns {Promise<StartSocialSignInOutput>} The redirect, or `unavailable`.
   * @throws {AccountRefusal} The refusals of `StartSsoReauthentication`, or
   * `desktop-handoff-disabled`.
   */
  public execute(input: StartDesktopHandoffSsoApprovalInput): Promise<StartSocialSignInOutput> {
    const epoch: number | null = this.epoch;
    if (epoch === null) {
      return Promise.reject(new AccountRefusal({ reason: 'desktop-handoff-disabled' }));
    }
    return this.start.execute(
      {
        actorUserId: input.actorUserId,
        sessionId: input.sessionId,
        attemptSequence: input.attemptSequence,
      },
      { codeChallenge: input.codeChallenge, epoch },
    );
  }
  // #endregion
}
