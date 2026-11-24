import { DomainError } from '../accounts/domain.error.js';

/**
 * A status message that breaks its shape: a pictogram that is not a lowercase kebab-case token of
 * 32 characters at most, a text empty once trimmed, longer than 80 characters or with a control
 * character, an invalid instant, or a stored generation that is not a nonnegative integer. The
 * contract validator refuses the members before the use case and the database checks the
 * generation, so here it is a defect.
 */
export class InvalidStatusMessageError extends DomainError {
  // #region Constructor
  /** Names the refused member without quoting its value. */
  public constructor(member: 'icon' | 'text' | 'clearsAt' | 'generation') {
    super(`The ${member} of the status message breaks its rule.`);
  }
  // #endregion
}
