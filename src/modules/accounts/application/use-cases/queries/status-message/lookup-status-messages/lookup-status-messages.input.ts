/**
 * The accounts of the members one organization-service answer listed, as the gateway passes them:
 * 0 to 100 UUIDs, possibly repeated or in another case.
 */
export interface LookupStatusMessagesInput {
  // #region Properties
  /** Ids of the accounts whose status messages are read. */
  readonly userIds: readonly string[];
  // #endregion
}
