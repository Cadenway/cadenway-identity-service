import type { ApprovalFlowTerms } from '../desktop-handoff/approval-flow-terms.model.js';
import type { ProofRecorder } from './proof-recorder.model.js';

/**
 * Interface FlowProofRecorder
 *
 * @description
 * A `ProofRecorder` for the finish of a company SSO flow, which also decides, once the receipt is
 * consumed, whether the flow is one it records: a re-authentication flow for the window of the
 * session, a desktop approval flow of the current handoff epoch for an approval.
 */
export interface FlowProofRecorder<TResult> extends ProofRecorder<TResult> {
  // #region Properties
  /**
   * Whether the flow must still be kept when the proof is recorded: a newer start of the session,
   * which deletes it, then refuses the finish as `auth.sso-reauthentication-expired`, so that a
   * superseded finish never records over the newer attempt.
   */
  readonly requiresKeptFlow: boolean;
  // #endregion

  // #region Methods
  /**
   * Method accepts
   *
   * @description
   * Whether the consumed flow is one this recorder records; a flow it refuses answers
   * `auth.sso-reauthentication-expired`, committed with the consumption.
   *
   * @param {ApprovalFlowTerms | undefined} approval - The terms of a desktop approval flow, or
   * `undefined` for a re-authentication flow.
   * @returns {boolean} Whether it accepts the flow.
   */
  accepts(approval: ApprovalFlowTerms | undefined): boolean;
  // #endregion
}
