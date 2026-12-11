import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import users from '../accounts/user.schema.js';

/**
 * Table `desktop_handoff_codes`: the desktop sign-in handoff codes issued and not redeemed yet
 * ("Desktop sign-in handoff" of the internal contract). `code_hash` is the SHA-256 of the code,
 * hexadecimal: the code itself is never stored. A code follows its account (no `organization_id`,
 * no policy) and goes with it; `session_id` names the issuing session of the sessions module,
 * without a foreign key. The redemption deletes the code in a transaction of its own before any
 * check, and every issue deletes the expired codes of the account.
 */
export default pgTable(
  'desktop_handoff_codes',
  {
    codeHash: text('code_hash').primaryKey(),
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
    index('desktop_handoff_codes_user_id_idx').on(table.userId),
    check('desktop_handoff_codes_epoch_check', sql`${table.epoch} >= 1`),
    check('desktop_handoff_codes_code_hash_check', sql`${table.codeHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
