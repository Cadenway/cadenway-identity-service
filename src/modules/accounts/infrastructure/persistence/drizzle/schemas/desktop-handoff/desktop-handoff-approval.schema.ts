import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import users from '../accounts/user.schema.js';

/**
 * Table `desktop_handoff_approvals`: the desktop sign-in handoff approvals ("Desktop sign-in
 * handoff" of the internal contract). An approval follows its account (no `organization_id`, no
 * policy) and goes with it. `session_id` names a session of the sessions module, without a foreign
 * key: the issue checks that the session is still open. The issue deletes the approval it consumes,
 * a new confirmation deletes the unused ones of its session, and every write deletes the expired
 * ones of the account. `revocation_generation` and `epoch` are those of the confirmation.
 */
export default pgTable(
  'desktop_handoff_approvals',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    revocationGeneration: bigint('revocation_generation', { mode: 'number' }).notNull(),
    epoch: integer('epoch').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('desktop_handoff_approvals_user_id_idx').on(table.userId),
    index('desktop_handoff_approvals_session_id_idx').on(table.sessionId),
    check('desktop_handoff_approvals_epoch_check', sql`${table.epoch} >= 1`),
    check(
      'desktop_handoff_approvals_code_challenge_check',
      sql`${table.codeChallenge} ~ '^[A-Za-z0-9_-]{43}$'`,
    ),
  ],
);
