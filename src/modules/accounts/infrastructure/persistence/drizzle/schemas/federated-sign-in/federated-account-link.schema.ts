import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import users from '../accounts/user.schema.js';

/**
 * A provider identity belongs to one Identity account at most, independently of the organization,
 * and an account has at most one active link per provider. Both unique indexes cover active rows
 * only, so a revoked identity can be linked again (`unlinkSignInProviderInternal`). They are built
 * concurrently by `src/migrate.ts` (migration 0016), which then drops the former index on every
 * identity digest.
 */
export const federatedAccountLinks = pgTable(
  'federated_account_links',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').$type<FederatedConnection['provider']>().notNull(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    identityHash: text('identity_hash').notNull(),
    status: text('status').$type<'active' | 'revoked'>().notNull(),
    /** Display label of the provider account, captured at the link and refreshed at each sign-in. */
    accountLabel: text('account_label'),
    /** Last federated sign-in through the link that opened a session or a two-step challenge. */
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('federated_account_links_active_identity_unique')
      .on(table.identityHash)
      .where(sql`status = 'active'`),
    uniqueIndex('federated_account_links_active_provider_unique')
      .on(table.userId, table.provider)
      .where(sql`status = 'active'`),
    index('federated_account_links_user_id_index').on(table.userId),
    check(
      'federated_account_links_provider_check',
      sql`${table.provider} in ('google', 'github', 'microsoft', 'gitlab', 'saml')`,
    ),
    check('federated_account_links_hash_check', sql`${table.identityHash} ~ '^[0-9a-f]{64}$'`),
    check('federated_account_links_status_check', sql`${table.status} in ('active', 'revoked')`),
    check(
      'federated_account_links_account_label_check',
      sql`${table.accountLabel} is null or char_length(${table.accountLabel}) between 1 and 254`,
    ),
  ],
);
