import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Table `session_revocation_generations`: the session revocation generation of each account
 * (`@cadenway/contracts` 0.73.0, "Desktop sign-in handoff"). An operation that ends the sessions
 * across the account, or turns two-step verification on, advances it in its transaction; every
 * desktop handoff approval and code records the generation of its creation and is refused once the
 * account's has moved. Its row is also the lock of the handoff: the operations that advance it and
 * the approval, the issue and the redemption of a handoff lock it before any session of the
 * account, so each either commits first or sees the other. A row is written by the first operation
 * that locks it; an account without one is at generation `0`. `user_id` names an account of the
 * accounts module without a foreign key. No `organization_id`, no policy.
 */
export default pgTable(
  'session_revocation_generations',
  {
    userId: uuid('user_id').primaryKey(),
    generation: bigint('generation', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'session_revocation_generations_generation_check',
      sql`${table.generation} between 0 and 9007199254740991`,
    ),
  ],
);
