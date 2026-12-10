import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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

/** Browser-bound sign-in attempts. Access is by a digest in a system transaction. */
export const federatedSignInFlows = pgTable(
  'federated_sign_in_flows',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    stateHash: text('state_hash').notNull(),
    receiptHash: text('receipt_hash'),
    state: jsonb('state').$type<FederatedSignInFlowState>().notNull(),
    /**
     * Display label of the provider account from a verified social sign-in callback, which the
     * finish writes on the link (`null`: the provider gave none). Kept out of `state`, which the
     * previous release restores and compares whole.
     */
    accountLabel: text('account_label'),
    /** Whether a callback of this release captured the label; `false` on a previous receipt. */
    accountLabelCaptured: boolean('account_label_captured').notNull().default(false),
    /**
     * Application (OAuth client id) that verified the identity a link callback recorded, which the
     * link finish compares with the configured one and writes on the link; `null` for any other
     * outcome or flow and on a previous receipt. Kept out of `state` for the same reason.
     */
    clientId: text('client_id'),
    /** Language of an explicitly accepted social sign-up, or null for sign-in and link flows. */
    signupLanguage: text('signup_language'),
    /**
     * The `attemptSequence` of the start of a re-authentication flow, which a start with a lower
     * one cannot replace while the row is kept; `null` for a start without one and for every other
     * flow. Kept out of `state` for the same reason as `accountLabel`.
     */
    reauthenticationAttemptSequence: bigint('reauthentication_attempt_sequence', {
      mode: 'number',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('federated_sign_in_flows_state_hash_unique').on(table.stateHash),
    uniqueIndex('federated_sign_in_flows_receipt_hash_unique').on(table.receiptHash),
    index('federated_sign_in_flows_expires_at_index').on(table.expiresAt, table.id),
    // The re-authentication flows of a session, which a new start replaces.
    index('federated_sign_in_flows_reauthentication_session_index')
      .on(sql`(${table.state} -> 'reauthentication' ->> 'sessionId')`)
      .where(sql`jsonb_exists(${table.state}, 'reauthentication')`),
    check('federated_sign_in_flows_state_hash_check', sql`${table.stateHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'federated_sign_in_flows_receipt_hash_check',
      sql`${table.receiptHash} is null or ${table.receiptHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check('federated_sign_in_flows_version_check', sql`${table.version} > 0`),
    check(
      'federated_sign_in_flows_account_label_check',
      sql`${table.accountLabel} is null or char_length(${table.accountLabel}) between 1 and 254`,
    ),
    check(
      'federated_sign_in_flows_account_label_captured_check',
      sql`${table.accountLabel} is null or ${table.accountLabelCaptured}`,
    ),
    check(
      'federated_sign_in_flows_client_id_check',
      sql`${table.clientId} is null or char_length(${table.clientId}) between 1 and 512`,
    ),
    check(
      'federated_sign_in_flows_signup_language_check',
      sql`${table.signupLanguage} is null or char_length(${table.signupLanguage}) between 1 and 35`,
    ),
    check(
      'federated_sign_in_flows_reauthentication_attempt_sequence_check',
      sql`${table.reauthenticationAttemptSequence} is null or (${table.reauthenticationAttemptSequence} between 1 and 9007199254740991 and jsonb_exists(${table.state}, 'reauthentication'))`,
    ),
  ],
);
