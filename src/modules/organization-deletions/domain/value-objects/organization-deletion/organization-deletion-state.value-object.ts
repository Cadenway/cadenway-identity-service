import type { OrganizationDeletionStatus } from './organization-deletion-status.value-object.js';

/** The deletion state this service keeps for one organization. */
export interface OrganizationDeletionState {
  // #region Properties
  /** The organization. */
  readonly organizationId: string;

  /** The last transition applied: `none` until the first one. */
  readonly status: OrganizationDeletionStatus;

  /** The highest `deletionSequence` applied, `0` before the first transition. */
  readonly deletionSequence: number;

  /** When the final deletion committed, its tombstone; `null` before. */
  readonly deletedAt: Date | null;

  /** When this service finished erasing its data of the organization; `null` before. */
  readonly erasedAt: Date | null;

  /** How many times the recovery enqueued the unfinished erasure again. */
  readonly erasureAttempts: number;

  /**
   * When the recovery may enqueue the erasure again if it has not finished by then; `null` before
   * the final deletion and once erased.
   */
  readonly nextErasureAt: Date | null;
  // #endregion
}
