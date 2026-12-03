import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Table `users`: the accounts. An account belongs to a person, not to an organization: the table has
 * no `organization_id` and therefore no row-level security policy (see the MODULE.md of the
 * accounts module). `email` holds the trimmed, lowercased address, unique; `email_verified_at` is
 * the verified flag, `null` until a code proves the address; `version` is the version of the
 * aggregate, the `ETag` of `GET /internal/v1/users/{userId}` and the `version` of its events;
 * `sign_up_count` counts the accepted sign-ups of the address for the account, so that its
 * verification requires the password of the latest one once it exceeds 1 (migration 0002).
 * `language` is the BCP 47 tag of the latest sign-up or of the profile, written by every insert;
 * its default is the `en` of the contract since migration 0018, which rewrites no existing row.
 * `display_name`, `job_title` and `time_zone` hold the profile of the mockup's "Profil" (migration
 * 0003): `null`, `null` and `Europe/Paris` for an account that never set them.
 * `password_changed_at` is when the password was last set (migration 0004, backfilled from the
 * credential); `delete_at` the end of a scheduled deletion, `null` without one, and
 * `deletion_checked_at` the last check that kept a due deletion because the account owned an
 * organization. `deletion_attempt_id` is assigned once when a due deletion is claimed.
 * `status_message_icon`, `status_message_text`, `status_message_clear_after` and
 * `status_message_clears_at` hold the personal status message of the account (migration 0012), all
 * `null` without one: the pictogram, the trimmed text and the "Effacer après" choice come together,
 * and `clears_at` is set exactly when that choice is not `never`. A message whose `clears_at` has
 * passed no longer exists, though its values stay until the next save. `status_message_version`
 * counts its actual changes, the `version` of `user.status-message-changed.v1` and the `ETag` of its
 * routes, apart from `version`, which a status message never moves.
 * `date_format`, `week_start`, `list_density`, `reduced_motion` and `single_key_shortcuts` hold the
 * preferences of Compte › Préférences (migration 0013), with the defaults of the contract
 * (`numeric`, `monday`, `standard`, `false`, `true`) for an account that never set them; each
 * enumeration is checked against the choices of `@cadenway/contracts` 0.50.0.
 */
export default pgTable(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    email: text('email').notNull(),
    name: text('name').notNull(),
    language: text('language').notNull().default('en'),
    displayName: text('display_name'),
    jobTitle: text('job_title'),
    timeZone: text('time_zone').notNull().default('Europe/Paris'),
    avatarId: uuid('avatar_id'),
    avatarGeneration: integer('avatar_generation').notNull().default(0),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    signUpCount: integer('sign_up_count').notNull().default(1),
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleteAt: timestamp('delete_at', { withTimezone: true }),
    deletionCheckedAt: timestamp('deletion_checked_at', { withTimezone: true }),
    deletionAttemptId: uuid('deletion_attempt_id'),
    statusMessageIcon: text('status_message_icon'),
    statusMessageText: text('status_message_text'),
    statusMessageClearAfter: text('status_message_clear_after'),
    statusMessageClearsAt: timestamp('status_message_clears_at', { withTimezone: true }),
    statusMessageVersion: integer('status_message_version').notNull().default(0),
    dateFormat: text('date_format').notNull().default('numeric'),
    weekStart: text('week_start').notNull().default('monday'),
    listDensity: text('list_density').notNull().default('standard'),
    reducedMotion: boolean('reduced_motion').notNull().default(false),
    singleKeyShortcuts: boolean('single_key_shortcuts').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_unique').on(table.email),
    index('users_delete_at_index')
      .on(table.deleteAt)
      .where(sql`${table.deleteAt} is not null`),
    check('users_version_check', sql`${table.version} >= 1`),
    check('users_sign_up_count_check', sql`${table.signUpCount} >= 1`),
    check('users_avatar_generation_check', sql`${table.avatarGeneration} >= 0`),
    check(
      'users_deletion_attempt_requires_schedule',
      sql`${table.deletionAttemptId} is null or ${table.deleteAt} is not null`,
    ),
    check('users_status_message_version_check', sql`${table.statusMessageVersion} >= 0`),
    check(
      'users_status_message_members_together',
      sql`(${table.statusMessageIcon} is null) = (${table.statusMessageText} is null) and (${table.statusMessageIcon} is null) = (${table.statusMessageClearAfter} is null)`,
    ),
    check(
      'users_status_message_clear_after_check',
      sql`${table.statusMessageClearAfter} is null or ${table.statusMessageClearAfter} in ('30-minutes', '1-hour', '4-hours', 'today', 'never')`,
    ),
    check(
      'users_status_message_clears_at_check',
      sql`case when ${table.statusMessageClearAfter} is null then ${table.statusMessageClearsAt} is null else (${table.statusMessageClearAfter} = 'never') = (${table.statusMessageClearsAt} is null) end`,
    ),
    check('users_date_format_check', sql`${table.dateFormat} in ('numeric', 'abbreviated', 'iso')`),
    check('users_week_start_check', sql`${table.weekStart} in ('monday', 'sunday', 'saturday')`),
    check(
      'users_list_density_check',
      sql`${table.listDensity} in ('compact', 'standard', 'comfortable')`,
    ),
  ],
);
