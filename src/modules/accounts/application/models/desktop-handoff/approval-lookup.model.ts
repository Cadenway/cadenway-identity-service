/**
 * Interface ApprovalLookup
 *
 * @description
 * What an issue requires of the approval it names: of this account and session, for this exact
 * challenge, unexpired at `now`, recorded under the account's current revocation generation and
 * the current handoff epoch.
 */
export interface ApprovalLookup {
  // #region Properties
  /** The id the issue names. */
  readonly id: string;

  /** The account. */
  readonly userId: string;

  /** The issuing session. */
  readonly sessionId: string;

  /** The challenge of the issue. */
  readonly codeChallenge: string;

  /** The account's current revocation generation. */
  readonly revocationGeneration: number;

  /** The current handoff epoch. */
  readonly epoch: number;

  /** The time of the issue. */
  readonly now: Date;
  // #endregion
}
