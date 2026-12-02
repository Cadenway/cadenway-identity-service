import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadConfig } from '@cadenway/nest-common';
import { provisionJobs } from '@cadenway/nest-jobs/provisioning';
import { finishOutboxLeaseMigration } from '@cadenway/nest-messaging/outbox/schema';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

import { migrationConfigSchema } from './config/app-config.js';
import type { MigrationConfig } from './config/app-config.js';
import { jobQueues } from './config/job-queues.js';

// Entry point of the one-off migration container (`node dist/migrate.js`), which the GitOps agent of
// cadenway-ops runs before it starts a new version. drizzle-kit is a development dependency and is
// not in the production image, so the migrations are applied with the runtime migrator.
//
// They run as the migrator role of MIGRATION_DATABASE_URL, which owns the tables: the application
// role of DATABASE_URL holds no DDL right and would be refused. The variable is validated only when
// there is something to apply, and a missing or malformed one stops the container with a
// ConfigError that names it.
//
// Then `provisionJobs` of @cadenway/nest-jobs installs or migrates the pg-boss schema (`pgboss`),
// creates or updates the queues of src/config/job-queues.ts and their dead-letter queues, and
// grants the application role its runtime access to them, which holds no DDL either. It is
// idempotent, like the migrations: the container runs both on every deployment.
/**
 * Constant migrationsFolder
 *
 * @description
 * Location of the migration files included in the service image.
 *
 * @type {string}
 */
const migrationsFolder: string = fileURLToPath(new URL('../migrations', import.meta.url));

/**
 * Constant APP_ROLE
 *
 * @description
 * The application role of this service's database, `identity_app` in every environment of
 * cadenway-ops (`docs/database.md` there) and in `compose.dev.yaml`: the role `provisionJobs`
 * grants the runtime access of the pg-boss schema to.
 *
 * @type {string}
 */
const APP_ROLE: string = 'identity_app';

/**
 * Constant concurrentIndexes
 *
 * @description
 * Indexes of live tables that the migrations declare in the schemas but do not build in their
 * transaction, where `CREATE INDEX` would block every write of the table while it scans it. The
 * migrator builds each with `CREATE INDEX CONCURRENTLY` once the migrations committed, outside any
 * transaction, as `finishOutboxLeaseMigration` does for the outbox: an index left invalid by an
 * interrupted build is dropped concurrently and built again, and one whose definition differs
 * stops the migration. Added by migration 0014 (deletion of an organization).
 *
 * @type {readonly { readonly name: string; readonly definition: string; readonly create: string }[]}
 */
const concurrentIndexes: readonly {
  readonly name: string;
  readonly definition: string;
  readonly create: string;
}[] = [
  {
    name: 'sessions_organization_id_index',
    definition:
      'CREATE INDEX sessions_organization_id_index ON public.sessions USING btree (organization_id) WHERE (organization_id IS NOT NULL)',
    create:
      'create index concurrently if not exists sessions_organization_id_index on public.sessions using btree (organization_id) where organization_id is not null',
  },
  {
    name: 'organization_choices_organization_id_index',
    definition:
      'CREATE INDEX organization_choices_organization_id_index ON public.organization_choices USING btree (organization_id)',
    create:
      'create index concurrently if not exists organization_choices_organization_id_index on public.organization_choices using btree (organization_id)',
  },
  {
    name: 'federated_account_links_active_identity_unique',
    definition:
      "CREATE UNIQUE INDEX federated_account_links_active_identity_unique ON public.federated_account_links USING btree (identity_hash) WHERE (status = 'active'::text)",
    create:
      "create unique index concurrently if not exists federated_account_links_active_identity_unique on public.federated_account_links using btree (identity_hash) where status = 'active'",
  },
  {
    name: 'federated_account_links_active_provider_unique',
    definition:
      "CREATE UNIQUE INDEX federated_account_links_active_provider_unique ON public.federated_account_links USING btree (user_id, provider) WHERE (status = 'active'::text)",
    create:
      "create unique index concurrently if not exists federated_account_links_active_provider_unique on public.federated_account_links using btree (user_id, provider) where status = 'active'",
  },
];

/**
 * Constant retiredIndexes
 *
 * @description
 * Indexes the schemas no longer declare, dropped concurrently once every index of
 * `concurrentIndexes` is valid, so the rule a retired index enforced holds through its replacement
 * first. Added by migration 0016: the unique index on every identity digest of
 * `federated_account_links`, which kept a revoked identity from being linked again, is replaced by
 * `federated_account_links_active_identity_unique`.
 *
 * @type {readonly string[]}
 */
const retiredIndexes: readonly string[] = ['federated_account_links_identity_hash_unique'];

/**
 * Function finishConcurrentIndexes
 *
 * @description
 * Builds the indexes of `concurrentIndexes` that are missing or invalid, concurrently, in the
 * session of the migrator that holds the migration lock, outside any transaction, then drops the
 * `retiredIndexes` concurrently. Idempotent: a valid index is left as it is.
 *
 * @param {pg.PoolClient} client - The session of the migrator, outside a transaction.
 * @returns {Promise<void>} Resolves once every index is valid.
 * @throws {Error} When an index exists with another definition.
 */
async function finishConcurrentIndexes(client: pg.PoolClient): Promise<void> {
  for (const index of concurrentIndexes) {
    const { rows } = await client.query<{ valid: boolean; definition: string }>(
      `select i.indisvalid as valid, pg_get_indexdef(i.indexrelid) as definition
         from pg_index i
         join pg_class c on c.oid = i.indexrelid
        where c.relnamespace = 'public'::regnamespace and c.relname = $1`,
      [index.name],
    );
    const current = rows[0];
    if (current !== undefined && current.definition !== index.definition) {
      throw new Error(`The index ${index.name} differs from its expected definition.`);
    }
    if (current?.valid === false) {
      await client.query(`drop index concurrently public.${index.name}`);
    }
    if (current?.valid !== true) {
      await client.query(index.create);
    }
  }
  for (const name of retiredIndexes) {
    await client.query(`drop index concurrently if exists public.${name}`);
  }
}

if (!existsSync(`${migrationsFolder}/meta/_journal.json`)) {
  console.log('No migration has been generated yet: nothing to apply.');
} else {
  const migration: Readonly<MigrationConfig> = loadConfig(migrationConfigSchema);
  const pool: pg.Pool = new pg.Pool({
    connectionString: migration.MIGRATION_DATABASE_URL,
    application_name: 'identity-service-migrator',
  });
  try {
    const client = await pool.connect();
    try {
      await client.query(
        "select pg_advisory_lock(hashtextextended('identity-service:migrations', 0))",
      );
      await migrate(drizzle({ client }), { migrationsFolder });
      await finishOutboxLeaseMigration(client);
      await finishConcurrentIndexes(client);
      console.log('Migrations applied.');
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
  await provisionJobs({
    connection: { connectionString: migration.MIGRATION_DATABASE_URL },
    appRole: APP_ROLE,
    queues: jobQueues,
  });
  console.log('Job queues provisioned.');
}
