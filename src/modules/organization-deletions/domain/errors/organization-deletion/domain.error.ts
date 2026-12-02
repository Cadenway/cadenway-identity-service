/**
 * Base of the errors the organization-deletions domain throws when a value or a transition would
 * break one of its rules.
 */
export abstract class DomainError extends Error {
  // #region Constructor
  /** Names the error after its class; the message describes the rule, without any value. */
  protected constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
  // #endregion
}
