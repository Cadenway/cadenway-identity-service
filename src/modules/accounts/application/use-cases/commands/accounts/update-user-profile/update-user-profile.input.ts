import type { ProfilePatch } from '../../../../../domain/value-objects/profile/profile-patch.value-object.js';

/**
 * Interface UpdateUserProfileInput
 *
 * @description
 * Who changes which profile, from which version, with which merge patch
 * (`PATCH /internal/v1/users/{userId}`).
 */
export interface UpdateUserProfileInput {
  // #region Properties
  /**
   * Property actorUserId
   *
   * @description
   * The user of the verified internal token, never a value of the request.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property userId
   *
   * @description
   * The account of the path.
   *
   * @type {string}
   * @readonly
   */
  readonly userId: string;

  /**
   * Property expectedVersions
   *
   * @description
   * The versions `If-Match` accepts, or `null` without a condition (no header, or `*`).
   *
   * @type {readonly number[] | null}
   * @readonly
   */
  readonly expectedVersions: readonly number[] | null;

  /**
   * Property patch
   *
   * @description
   * The members of the profile and the preferences to change: a member left out is kept, `null`
   * clears `displayName` or `jobTitle`.
   *
   * @type {ProfilePatch}
   * @readonly
   */
  readonly patch: ProfilePatch;
  // #endregion
}
