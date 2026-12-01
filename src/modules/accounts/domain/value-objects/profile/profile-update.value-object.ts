import type { User } from '../../aggregates/account/user.aggregate.js';
import type { AccountPreferencesSnapshot } from '../preferences/account-preferences-snapshot.value-object.js';

/**
 * Interface ProfileUpdate
 *
 * @description
 * The account after a profile patch and the members that moved, in the order of the contract
 * (`changed` of `user.profile-updated.v1`): `name`, `displayName`, `jobTitle`, `timeZone`,
 * `language`, and apart from them the preferences that moved, which never travel in an event. Both
 * empty mean the patch changed nothing and `user` is the same account.
 */
export interface ProfileUpdate {
  // #region Properties
  /**
   * Property user
   *
   * @description
   * The account after the patch, with the next version when something changed.
   *
   * @type {User}
   * @readonly
   */
  readonly user: User;

  /**
   * Property changed
   *
   * @description
   * The members of the profile that moved, the `changed` of `user.profile-updated.v1`.
   *
   * @type {readonly string[]}
   * @readonly
   */
  readonly changed: readonly string[];

  /**
   * Property changedPreferences
   *
   * @description
   * The preferences that moved, in the order of the contract: they take the next version of the
   * account but emit nothing.
   *
   * @type {readonly (keyof AccountPreferencesSnapshot)[]}
   * @readonly
   */
  readonly changedPreferences: readonly (keyof AccountPreferencesSnapshot)[];
  // #endregion
}
