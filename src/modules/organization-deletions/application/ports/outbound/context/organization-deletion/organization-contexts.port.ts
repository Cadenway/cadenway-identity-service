/**
 * Runs work in the organization context of an organization this service learned from a trusted
 * source (its own job, the export of organization-service), so that its tenant transactions act
 * on that organization.
 */
export interface OrganizationContexts {
  // #region Methods
  /** Runs `work` in the context of the organization, as the system actor of this service. */
  runIn<TResult>(organizationId: string, work: () => Promise<TResult>): Promise<TResult>;
  // #endregion
}
