import { DomainError } from '../accounts/domain.error.js';

/**
 * A status message that breaks its shape: a pictogram that is not a lowercase kebab-case token of
 * 32 characters at most, a text empty once trimmed, longer than 80 UTF-16 code units or with a
 * control character, an unknown "Effacer après" choice, a `clearsAt` that is invalid or does not
 * match it, or a stored version that is not a nonnegative integer. The contract validator refuses
 * the members before the use case and the database checks the stored ones, so here it is a defect.
 */
export class InvalidStatusMessageError extends DomainError {
  // #region Constructor
  /** Names the refused member without quoting its value. */
  public constructor(member: 'icon' | 'text' | 'clearAfter' | 'clearsAt' | 'version') {
    super(`The ${member} of the status message breaks its rule.`);
  }
  // #endregion
}
