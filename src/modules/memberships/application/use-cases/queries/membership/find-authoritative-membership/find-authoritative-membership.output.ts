/** The current membership Organization proved for the verified actor and tenant. */
export interface FindAuthoritativeMembershipOutput {
  // #region Properties
  /** The generation of the current membership. */
  readonly memberId: string;

  /** The verified organization. */
  readonly organizationId: string;

  /** The verified account. */
  readonly userId: string;

  /** The current role. */
  readonly role: 'owner' | 'admin' | 'member' | 'guest';

  /**
   * The `apiTokenGeneration` of the proof: the count of the cancellations of a deletion of the
   * organization, `0` when the proof carries none.
   */
  readonly apiTokenGeneration: number;
  // #endregion
}
