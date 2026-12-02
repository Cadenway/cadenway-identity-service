/**
 * Organization-service could not confirm the membership a SAML link depends on, so the removal of
 * the last other method fails closed and keeps the link (`503 organization.unavailable`).
 */
export class MembershipUnverifiable extends Error {
  // #region Constructor
  /** Carries no upstream detail. */
  public constructor() {
    super('The organization membership could not be verified.');
    this.name = 'MembershipUnverifiable';
  }
  // #endregion
}
