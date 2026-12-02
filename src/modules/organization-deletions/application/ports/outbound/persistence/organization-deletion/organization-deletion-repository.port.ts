import type { ClearanceAttempts } from '../../../../models/organization-deletion/clearance-attempts.model.js';
import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';

/** The deletion state of an organization, in the tenant transaction of that organization. */
export interface OrganizationDeletionRepository {
  // #region Methods
  /**
   * Locks the deletion state of the organization until the transaction ends, starting one with no
   * transition applied when it has none yet.
   */
  lock(organizationId: string): Promise<OrganizationDeletion>;

  /** Writes the state of a deletion this transaction locked. */
  save(deletion: OrganizationDeletion): Promise<void>;

  /**
   * Records that the session contexts are to be cleared for this `deletionId`, to be checked again
   * at `firstCheckAt`: `true` the first time, `false` when it was already recorded.
   */
  recordClearance(organizationId: string, deletionId: string, firstCheckAt: Date): Promise<boolean>;

  /**
   * Locks the clearance of a deletion and answers its attempts while it is pending, `null` once it
   * completed or when it was never recorded.
   */
  lockPendingClearance(
    organizationId: string,
    deletionId: string,
  ): Promise<ClearanceAttempts | null>;

  /** Records one more attempt of a pending clearance and when it is checked next. */
  saveClearanceAttempt(
    organizationId: string,
    deletionId: string,
    attempts: ClearanceAttempts,
  ): Promise<void>;

  /**
   * Locks the clearance of a deletion and tells whether it is still to run: `pending`, or
   * `completed` once finished, or `missing` when it was never recorded.
   */
  lockClearance(
    organizationId: string,
    deletionId: string,
  ): Promise<'pending' | 'completed' | 'missing'>;

  /** Records the end of the clearance of a deletion; a second record changes nothing. */
  completeClearance(organizationId: string, deletionId: string, now: Date): Promise<void>;
  // #endregion
}
