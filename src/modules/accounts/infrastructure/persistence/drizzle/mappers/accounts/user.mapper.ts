import { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import { AccountPreferences } from '../../../../../domain/value-objects/preferences/account-preferences.value-object.js';
import type { DateFormat } from '../../../../../domain/value-objects/preferences/date-format.value-object.js';
import type { ListDensity } from '../../../../../domain/value-objects/preferences/list-density.value-object.js';
import type { WeekStart } from '../../../../../domain/value-objects/preferences/week-start.value-object.js';
import type users from '../../schemas/accounts/user.schema.js';

/**
 * Type UserRow
 *
 * @description
 * A row of `users`.
 *
 * @type {typeof users.$inferSelect}
 */
export type UserRow = typeof users.$inferSelect;

/**
 * Reads the preference columns of a row. The text columns are typed `string` by Drizzle; the
 * domain checks them against their choices, which the checks of migration 0013 already enforce.
 *
 * @param row - The preference columns of the row.
 * @returns The preferences of the account.
 * @throws {InvalidPreferenceError} When a stored value is outside its choices, a defect.
 */
export function toAccountPreferences(
  row: Pick<
    UserRow,
    'dateFormat' | 'weekStart' | 'listDensity' | 'reducedMotion' | 'singleKeyShortcuts'
  >,
): AccountPreferences {
  return AccountPreferences.of({
    dateFormat: row.dateFormat as DateFormat,
    weekStart: row.weekStart as WeekStart,
    listDensity: row.listDensity as ListDensity,
    reducedMotion: row.reducedMotion,
    singleKeyShortcuts: row.singleKeyShortcuts,
  });
}

/**
 * Function toUser
 *
 * @description
 * Maps a row to the account it stores.
 *
 * @param {UserRow} row - The row.
 * @returns {User} The account.
 */
export function toUser(row: UserRow): User {
  return User.restore({
    id: row.id,
    email: EmailAddress.of(row.email),
    name: row.name,
    language: row.language,
    displayName: row.displayName,
    jobTitle: row.jobTitle,
    timeZone: row.timeZone,
    preferences: toAccountPreferences(row),
    avatarId: row.avatarId,
    avatarGeneration: row.avatarGeneration,
    emailVerifiedAt: row.emailVerifiedAt,
    version: row.version,
    signUpCount: row.signUpCount,
    passwordChangedAt: row.passwordChangedAt,
    deleteAt: row.deleteAt,
  });
}
