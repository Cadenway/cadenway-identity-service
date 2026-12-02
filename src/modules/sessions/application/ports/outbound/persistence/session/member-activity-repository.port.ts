import type { MemberActivity } from '../../../../models/session/member-activity.model.js';
import type { RecordedActivityWindow } from '../../../../models/session/recorded-activity-window.model.js';

/**
 * Interface MemberActivityRepository
 *
 * @description
 * The last five-minute window of activity recorded for each membership
 * (`member_activity_windows`), the throttle of `user.activity-recorded.v1`. It keeps the latest
 * window of each membership only, never a history.
 */
export interface MemberActivityRepository {
  // #region Methods
  /**
   * Method hasCurrentWindow
   *
   * @description
   * Whether the membership already recorded the five-minute UTC window that holds the time of the
   * transaction, read without a lock.
   *
   * @param {MemberActivity} activity - The membership and its organization.
   * @returns {Promise<boolean>} `true` when that window is recorded.
   */
  hasCurrentWindow(activity: MemberActivity): Promise<boolean>;

  /**
   * Method recordWindow
   *
   * @description
   * Records the five-minute UTC window that holds the time of the transaction, when it is later
   * than the last window recorded for the membership, with the next version of its record.
   * Concurrent transactions of one window record it once: the others wait for the first and then
   * find it recorded. Nothing counts as recorded before the transaction commits.
   *
   * @param {MemberActivity} activity - The membership, its organization and its account.
   * @returns {Promise<RecordedActivityWindow | null>} The new window and version, or `null` when
   * the window was already recorded.
   */
  recordWindow(activity: MemberActivity): Promise<RecordedActivityWindow | null>;

  /**
   * Method eraseOfUser
   *
   * @description
   * Deletes the activity windows of every membership of a deleted account.
   *
   * @param {string} userId - The account.
   * @returns {Promise<void>} Resolves once deleted.
   */
  eraseOfUser(userId: string): Promise<void>;
  // #endregion
}
