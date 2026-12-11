import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { LockRevocationGenerationInput } from './lock-revocation-generation.input.js';
import type { LockRevocationGenerationOutput } from './lock-revocation-generation.output.js';

/**
 * Class LockRevocationGeneration
 *
 * @description
 * Locks the session revocation generation of an account and reads it ("Desktop sign-in handoff"),
 * in the system transaction of its caller, which it joins. The approval, the issue and the
 * redemption of a desktop handoff take it after the lock of the account and before any session of
 * the account, as the operations that advance it do: an account-wide revocation then either commits
 * before them, and they read its generation, or waits for them, and finds what they wrote.
 */
export class LockRevocationGeneration {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The system transaction, joined to the one of the caller.
   *
   * @type {SessionsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: SessionsUnitOfWork;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transaction.
   *
   * @param {SessionsUnitOfWork} unitOfWork - The system transaction.
   * @constructor
   */
  public constructor(unitOfWork: SessionsUnitOfWork) {
    this.unitOfWork = unitOfWork;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Locks the generation of the account and returns it.
   *
   * @param {LockRevocationGenerationInput} input - The account.
   * @returns {Promise<LockRevocationGenerationOutput>} Its current generation.
   */
  public async execute(
    input: LockRevocationGenerationInput,
  ): Promise<LockRevocationGenerationOutput> {
    return this.unitOfWork.run(
      async (store: SessionsStore): Promise<LockRevocationGenerationOutput> => ({
        generation: await store.revocationGenerations.lock(input.userId),
      }),
    );
  }
  // #endregion
}
