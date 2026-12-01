import { DomainError } from '../accounts/domain.error.js';

/**
 * A preference of the account outside its choices: a date format, a first day of the week or a
 * list density the contract does not list, or a switch that is not a boolean. The contract
 * validator refuses them before the use case and the database checks the stored ones, so here it
 * is a defect.
 */
export class InvalidPreferenceError extends DomainError {
  // #region Constructor
  /** Names the refused preference without quoting its value. */
  public constructor(
    member: 'dateFormat' | 'weekStart' | 'listDensity' | 'reducedMotion' | 'singleKeyShortcuts',
  ) {
    super(`The ${member} preference of the account breaks its rule.`);
  }
  // #endregion
}
