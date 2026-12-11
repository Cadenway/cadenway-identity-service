import type { AccountsStore } from '../transactions/accounts-store.model.js';

/**
 * Interface ProofRecorder
 *
 * @description
 * What a confirmed proof of "Recent authentication" records, in the transaction that checked it:
 * the window of recent authentication of the session for the re-authentication routes, a desktop
 * handoff approval for the handoff routes. The confirmations call `afterAccountLock` right after
 * they lock the account, before any session, and `record` once the proof passed.
 */
export interface ProofRecorder<TResult> {
  // #region Methods
  /**
   * Method afterAccountLock
   *
   * @description
   * Runs right after the lock on the account, before the confirmation reads or locks a session.
   *
   * @param {string} userId - The account.
   * @returns {Promise<void>} Resolves once done.
   */
  afterAccountLock(userId: string): Promise<void>;

  /**
   * Method record
   *
   * @description
   * Records the confirmed proof.
   *
   * @param {AccountsStore} store - The transaction of the confirmation.
   * @param {string} userId - The account.
   * @param {string} sessionId - The session of the confirmation.
   * @param {'password' | 'email-code' | 'sso' | 'two-step'} method - What the proof was.
   * @returns {Promise<TResult | null>} What it recorded, `null` when the session is not open.
   */
  record(
    store: AccountsStore,
    userId: string,
    sessionId: string,
    method: 'password' | 'email-code' | 'sso' | 'two-step',
  ): Promise<TResult | null>;
  // #endregion
}
