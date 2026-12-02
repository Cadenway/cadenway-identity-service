/**
 * Organization-service's current membership proof confirms that the actor is not a member of the
 * organization of the request: unknown organization, removed membership, or an organization whose
 * deletion is pending or done (`404 organization.not-found`, the refusal of every proof-dependent
 * route, which "A scheduled organization leaves every context" names).
 */
export class MembershipNotProven extends Error {
  // #region Constructor
  /** Refuses the creation. */
  public constructor() {
    super('The organization does not prove a current membership of the actor.');
    this.name = 'MembershipNotProven';
  }
  // #endregion
}
