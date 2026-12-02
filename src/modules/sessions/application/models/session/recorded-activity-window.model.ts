/**
 * Interface RecordedActivityWindow
 *
 * @description
 * A five-minute window of activity a membership had not recorded yet, as its transaction recorded
 * it: what `user.activity-recorded.v1` carries.
 */
export interface RecordedActivityWindow {
  // #region Properties
  /**
   * Property lastActiveAt
   *
   * @description
   * The start of the window, a multiple of five minutes in UTC.
   *
   * @type {Date}
   * @readonly
   */
  readonly lastActiveAt: Date;

  /**
   * Property version
   *
   * @description
   * The version of the activity record of the membership: 1 for its first window, one more at
   * each later one.
   *
   * @type {number}
   * @readonly
   */
  readonly version: number;
  // #endregion
}
