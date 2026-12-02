import type { Session } from '../../../../../domain/aggregates/session/session.aggregate.js';
import type { DeviceDescription } from '../../../../models/session/device-description.model.js';
import type { MemberActivity } from '../../../../models/session/member-activity.model.js';
import type { RecordedActivityWindow } from '../../../../models/session/recorded-activity-window.model.js';

/**
 * Interface SessionEvents
 *
 * @description
 * The events of the sessions module, appended to the outbox in the transaction of the change. Only
 * `user.activity-recorded.v1` belongs to an organization; the others carry `organizationId: null`.
 */
export interface SessionEvents {
  // #region Methods
  /**
   * Method sessionRevoked
   *
   * @description
   * Appends `session.revoked.v1` with the version of the revoked session.
   *
   * @param {Session} session - The revoked session.
   * @param {string} actorUserId - The user who revoked it.
   * @returns {Promise<void>} Resolves once appended.
   */
  sessionRevoked(session: Session, actorUserId: string): Promise<void>;

  /** Appends the session's new organization selection version. */
  sessionOrganizationChanged(session: Session): Promise<void>;

  /**
   * Method sessionOpenedOnNewDevice
   *
   * @description
   * Appends `session.opened-on-new-device.v1` for a session a sign-in has just opened.
   *
   * @param {Session} session - The new session.
   * @param {{ readonly device: DeviceDescription; readonly ipAddress: string }} client - The
   * device and the address of the browser.
   * @param {{ readonly email: string; readonly name: string; readonly language: string; readonly timeZone: string }} notice
   * - Whom the e-mail addresses.
   * @returns {Promise<void>} Resolves once appended.
   */
  sessionOpenedOnNewDevice(
    session: Session,
    client: { readonly device: DeviceDescription; readonly ipAddress: string },
    notice: {
      readonly email: string;
      readonly name: string;
      readonly language: string;
      readonly timeZone: string;
    },
  ): Promise<void>;

  /**
   * Method memberActivityRecorded
   *
   * @description
   * Appends `user.activity-recorded.v1` for a window of activity of a membership its transaction
   * has just recorded. Unlike the other events of the module, it belongs to the organization of
   * the membership.
   *
   * @param {MemberActivity} activity - The membership, its organization and its account.
   * @param {RecordedActivityWindow} window - The window and the version of the record.
   * @returns {Promise<void>} Resolves once appended.
   */
  memberActivityRecorded(activity: MemberActivity, window: RecordedActivityWindow): Promise<void>;
  // #endregion
}
