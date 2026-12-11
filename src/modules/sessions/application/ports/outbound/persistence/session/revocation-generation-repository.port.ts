/**
 * Interface RevocationGenerationRepository
 *
 * @description
 * The session revocation generation of each account (`session_revocation_generations`), whose row
 * is the lock that the account-wide revocations and the desktop sign-in handoff take before any
 * session of the account.
 */
export interface RevocationGenerationRepository {
  // #region Methods
  /**
   * Method lock
   *
   * @description
   * Locks the row of the account until the end of the transaction, writing it at `0` when the
   * account has none yet, and returns its generation.
   *
   * @param {string} userId - The account.
   * @returns {Promise<number>} The current generation.
   */
  lock(userId: string): Promise<number>;

  /**
   * Method advance
   *
   * @description
   * Moves the generation of the account to the next one, under the lock of its row, which the
   * statement takes when the caller has not already.
   *
   * @param {string} userId - The account.
   * @returns {Promise<number>} The new generation.
   */
  advance(userId: string): Promise<number>;

  /**
   * Method eraseOfUser
   *
   * @description
   * Deletes the row of an account erased for good.
   *
   * @param {string} userId - The account.
   * @returns {Promise<void>} Resolves once deleted.
   */
  eraseOfUser(userId: string): Promise<void>;
  // #endregion
}
