import { DomainError } from './domain.error.js';

/** A deletion state, stored or carried by an event, that breaks an invariant: a defect of data. */
export class InvalidOrganizationDeletionError extends DomainError {
  // #region Constructor
  /** Names the broken invariant. */
  public constructor(invariant: string) {
    super(`The deletion of the organization breaks an invariant: ${invariant}.`);
  }
  // #endregion
}
