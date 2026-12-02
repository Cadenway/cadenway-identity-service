import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import type { MemberActivity } from '../../../../../application/models/session/member-activity.model.js';
import type { RecordedActivityWindow } from '../../../../../application/models/session/recorded-activity-window.model.js';
import type { MemberActivityRepository } from '../../../../../application/ports/outbound/persistence/session/member-activity-repository.port.js';
import { MEMBER_ACTIVITY_WINDOW_MINUTES } from '../../../../../domain/policies/session/member-activity-window.policy.js';
import windows from '../../schemas/session/member-activity-window.schema.js';

/**
 * The start of the five-minute UTC window that holds the time of the transaction, in SQL: one
 * instant for the whole transaction, the one the outbox writes as `occurredAt`.
 *
 * @returns {SQL} The expression.
 */
function currentWindow(): SQL {
  return sql`date_bin(make_interval(mins => ${MEMBER_ACTIVITY_WINDOW_MINUTES}::int), now(), timestamptz '1970-01-01 00:00:00+00')`;
}

/**
 * Class DrizzleMemberActivityRepository
 *
 * @description
 * `MemberActivityRepository` on `member_activity_windows`, keyed by organization and membership.
 * The window is the one of the time of the transaction (`now()`), the instant the outbox gives the
 * `occurredAt` of the event appended with it, so `lastActiveAt` is never later than `occurredAt`
 * whatever the drift between the clocks of the service and of the database.
 */
export class DrizzleMemberActivityRepository implements MemberActivityRepository {
  // #region Properties
  /**
   * Property db
   *
   * @description
   * The Drizzle database of the transaction.
   *
   * @type {TransactionDatabase}
   * @readonly
   */
  private readonly db: TransactionDatabase;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Binds the repository to a transaction.
   *
   * @param {TransactionDatabase} db - The Drizzle database of the transaction.
   * @constructor
   */
  public constructor(db: TransactionDatabase) {
    this.db = db;
  }
  // #endregion

  // #region Methods
  /**
   * Method hasCurrentWindow
   *
   * @description
   * Whether the membership already recorded the window of the transaction, by a read through the
   * key that takes no row lock: the requests of a recorded window never queue on its row.
   *
   * @param {MemberActivity} activity - The membership and its organization.
   * @returns {Promise<boolean>} `true` when the current window is recorded.
   */
  public async hasCurrentWindow(activity: MemberActivity): Promise<boolean> {
    const recorded: { current: boolean }[] = await this.db
      .select({ current: sql<boolean>`${windows.lastActiveAt} >= ${currentWindow()}` })
      .from(windows)
      .where(
        and(
          eq(windows.organizationId, activity.organizationId),
          eq(windows.memberId, activity.memberId),
        ),
      )
      .limit(1);
    return recorded[0]?.current === true;
  }

  /**
   * Method recordWindow
   *
   * @description
   * One upsert through the key: inserts version 1 for a membership without a row, or moves its row
   * to the window of the transaction with the next version when that window is still later than
   * the recorded one; otherwise updates nothing and returns no row. Concurrent transactions that
   * both found an older window meet here: the second waits on the row the first wrote and, once
   * that commits, finds its window recorded; if the first rolls back, the waiting one records the
   * window itself.
   *
   * @param {MemberActivity} activity - The membership, its organization and its account.
   * @returns {Promise<RecordedActivityWindow | null>} The new window and version, or `null`.
   */
  public async recordWindow(activity: MemberActivity): Promise<RecordedActivityWindow | null> {
    const rows: { lastActiveAt: Date; version: number }[] = await this.db
      .insert(windows)
      .values({
        organizationId: activity.organizationId,
        memberId: activity.memberId,
        userId: activity.userId,
        lastActiveAt: currentWindow(),
        version: 1,
      })
      .onConflictDoUpdate({
        target: [windows.organizationId, windows.memberId],
        set: {
          lastActiveAt: sql`excluded.last_active_at`,
          version: sql`${windows.version} + 1`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`${windows.lastActiveAt} < excluded.last_active_at`,
      })
      .returning({ lastActiveAt: windows.lastActiveAt, version: windows.version });
    const recorded: { lastActiveAt: Date; version: number } | undefined = rows[0];
    return recorded === undefined
      ? null
      : { lastActiveAt: recorded.lastActiveAt, version: recorded.version };
  }

  /**
   * Method eraseOfUser
   *
   * @description
   * Deletes the windows of every membership of an account, through the index on `user_id`.
   *
   * @param {string} userId - The account.
   * @returns {Promise<void>} Resolves once deleted.
   */
  public async eraseOfUser(userId: string): Promise<void> {
    await this.db.delete(windows).where(eq(windows.userId, userId));
  }
  // #endregion
}
