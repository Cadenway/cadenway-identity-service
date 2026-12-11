import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { FederatedSignInFlowState } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import users from '../accounts/user.schema.js';

/**
 * Table `desktop_handoff_sso_flows`: the company SSO flows that approve one desktop sign-in
 * handoff (`POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso`). Each holds a
 * re-authentication flow of `FederatedSignInFlow` in `state`, stored apart from
 * `federated_sign_in_flows` so that a version of identity-service without the desktop approval
 * never finds one from the RelayState of its SAML callback, and so that a start replaces, and is
 * ordered against, the desktop approval flows of its session only. `code_challenge` and `epoch`
 * are those of the start; `attempt_sequence` is its `attemptSequence`, or `null`. A flow follows
 * its account (no `organization_id`, no policy); `session_id` names a session of the sessions
 * module, without a foreign key. A start deletes the flows of its session and the expired flows of
 * its account, the expiry sweep of the federation flows the others; the account erasure removes
 * them by cascade.
 */
export default pgTable(
  'desktop_handoff_sso_flows',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').notNull(),
    stateHash: text('state_hash').notNull(),
    receiptHash: text('receipt_hash'),
    state: jsonb('state').$type<FederatedSignInFlowState>().notNull(),
    codeChallenge: text('code_challenge').notNull(),
    epoch: integer('epoch').notNull(),
    attemptSequence: bigint('attempt_sequence', { mode: 'number' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('desktop_handoff_sso_flows_state_hash_unique').on(table.stateHash),
    uniqueIndex('desktop_handoff_sso_flows_receipt_hash_unique').on(table.receiptHash),
    index('desktop_handoff_sso_flows_user_id_idx').on(table.userId),
    index('desktop_handoff_sso_flows_session_id_idx').on(table.sessionId),
    // The expiry sweep of the federation flows.
    index('desktop_handoff_sso_flows_expires_at_idx').on(table.expiresAt, table.id),
    check('desktop_handoff_sso_flows_state_hash_check', sql`${table.stateHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'desktop_handoff_sso_flows_receipt_hash_check',
      sql`${table.receiptHash} is null or ${table.receiptHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'desktop_handoff_sso_flows_code_challenge_check',
      sql`${table.codeChallenge} ~ '^[A-Za-z0-9_-]{43}$'`,
    ),
    check('desktop_handoff_sso_flows_epoch_check', sql`${table.epoch} >= 1`),
    check(
      'desktop_handoff_sso_flows_attempt_sequence_check',
      sql`${table.attemptSequence} is null or ${table.attemptSequence} between 1 and 9007199254740991`,
    ),
    check('desktop_handoff_sso_flows_version_check', sql`${table.version} > 0`),
  ],
);
