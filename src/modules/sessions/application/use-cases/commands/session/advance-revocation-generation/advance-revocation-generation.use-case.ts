import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { AdvanceRevocationGenerationInput } from './advance-revocation-generation.input.js';
import type { AdvanceRevocationGenerationOutput } from './advance-revocation-generation.output.js';

/**
 * Class AdvanceRevocationGeneration
 *
 * @description
 * Moves the session revocation generation of an account to the next one ("Desktop sign-in
 * handoff"), in the system transaction of its caller, which it joins: the password reset that closes
 * the other sessions, the scheduling of the deletion and the turning on of two-step verification, all
 * of the accounts module. Every desktop handoff approval and code recorded under an earlier
 * generation is refused from the commit of the caller on. The caller locks the generation first,
 * before any session of the account, as every holder of the lock does.
 */
export class AdvanceRevocationGeneration {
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
   * Advances the generation of the account.
   *
   * @param {AdvanceRevocationGenerationInput} input - The account.
   * @returns {Promise<AdvanceRevocationGenerationOutput>} Its new generation.
   */
  public async execute(
    input: AdvanceRevocationGenerationInput,
  ): Promise<AdvanceRevocationGenerationOutput> {
    return this.unitOfWork.run(
      async (store: SessionsStore): Promise<AdvanceRevocationGenerationOutput> => ({
        generation: await store.revocationGenerations.advance(input.userId),
      }),
    );
  }
  // #endregion
}
