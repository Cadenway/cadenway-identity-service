import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  GetUserResponse,
  UpdateUserResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import { createApplication, InternalTokenSigner, loadConfig } from '@cadenway/nest-common';
import type {
  Ed25519PrivateJwk,
  Ed25519PublicJwk,
  InternalTokenClaims,
} from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { appConfigSchema } from '../src/config/app-config.js';

// The preferences of Compte › Préférences (`@cadenway/contracts` 0.50.0) on the service as main.ts
// assembles it, against a disposable PostgreSQL and NATS started from compose.dev.yaml (see
// service-wiring.int-spec.ts). The accounts are written by the migrator role before migration
// 0013 exists, as the running version would have left them, then the migrator applies 0013 and
// the rest: the defaults, each preference saved alone through `PATCH /internal/v1/users/{userId}`,
// the version and `If-Match`, the refused values, and `user.profile-updated.v1`, never appended
// for preferences.

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the other specs and from any developer stack. */
const project = `cadenway-identity-service-preferences-test-${String(process.pid)}`;

/** Migrations applied before the accounts are written: 0000 to 0012_status_message. */
const MIGRATIONS_BEFORE_PREFERENCES = 13;

/** Camille Martin (CM), of Atelier Nord. */
const camilleId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** Inès Robert, of Atelier Nord. */
const inesId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** Hugo Durand, of Atelier Nord. */
const hugoId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b32';

/** The preferences of an account that never set them, as the contract gives them. */
const DEFAULTS = {
  dateFormat: 'numeric',
  weekStart: 'monday',
  listDensity: 'standard',
  reducedMotion: false,
  singleKeyShortcuts: true,
} as const;

/**
 * Runs `docker compose` on the throwaway project.
 *
 * @param args - Compose command and its arguments.
 * @returns The standard output.
 */
function compose(...args: readonly string[]): string {
  return execFileSync(
    'docker',
    ['compose', '--project-name', project, '--file', composeFile, ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, DEV_POSTGRES_PORT: '0', DEV_NATS_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

/**
 * Reads the published host port of a service of the project.
 *
 * @param service - Compose service.
 * @param port - Port inside the container.
 * @returns The host port.
 */
function hostPort(service: string, port: string): string {
  return compose('port', service, port).trim().split(':').at(-1) ?? '';
}

/**
 * Creates an Ed25519 key pair in the JWK forms the internal token uses.
 *
 * @param kid - Key id.
 * @returns The public key for the verifier and the private key for a signer.
 */
function keyPair(kid: string): {
  readonly publicJwk: Ed25519PublicJwk;
  readonly privateJwk: Ed25519PrivateJwk;
} {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  if (x === undefined || d === undefined) {
    throw new Error('Node returned an Ed25519 JWK without its key material.');
  }
  const publicJwk: Ed25519PublicJwk = { kty: 'OKP', crv: 'Ed25519', x, kid };
  return { publicJwk, privateJwk: { ...publicJwk, d } };
}

/**
 * Applies the migrations before 0013 and records them in the journal of drizzle, as a database
 * of the running version holds them.
 *
 * @param migrator - A pool of the migrator role.
 */
async function applyMigrationsBeforePreferences(migrator: pg.Pool): Promise<void> {
  const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
  const migrations = readMigrationFiles({ migrationsFolder });
  expect(migrations[MIGRATIONS_BEFORE_PREFERENCES]?.sql.join('')).toContain('"date_format"');
  const client = await migrator.connect();
  try {
    await client.query('begin');
    await client.query('create schema drizzle');
    await client.query(`create table drizzle.__drizzle_migrations (
      id serial primary key, hash text not null, created_at bigint)`);
    for (const migration of migrations.slice(0, MIGRATIONS_BEFORE_PREFERENCES)) {
      for (const statement of migration.sql) {
        await client.query(statement);
      }
      await client.query(
        'insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)',
        [migration.hash, migration.folderMillis],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Applies the remaining migrations with `src/migrate.ts`, as the migration container does.
 */
async function runMigrator(): Promise<void> {
  vi.resetModules();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    await import('../src/migrate.js');
  } finally {
    log.mockRestore();
  }
}

describe('identity-service account preferences', () => {
  const apiGateway = keyPair('test-api-gateway');
  let app: NestExpressApplication;
  let gateway: InternalTokenSigner;
  let migrator: pg.Pool;

  /**
   * The claims of a signed-in user.
   *
   * @param userId - Id of the user.
   * @returns The claims.
   */
  function user(userId: string): InternalTokenClaims {
    return { actor: { type: 'user', id: userId }, organizationId: null };
  }

  /**
   * Reads an account.
   *
   * @param userId - The actor and the account.
   * @returns The response.
   */
  async function read(userId: string): Promise<Response> {
    return request(app.getHttpServer())
      .get(`/internal/v1/users/${userId}`)
      .set('Authorization', `Bearer ${await gateway.sign('identity-service', user(userId))}`);
  }

  /**
   * Patches the profile and the preferences of an account.
   *
   * @param userId - The actor and the account.
   * @param body - The merge patch.
   * @param ifMatch - The `If-Match` header, if any.
   * @returns The response.
   */
  async function patch(userId: string, body: object, ifMatch?: string): Promise<Response> {
    const pending = request(app.getHttpServer())
      .patch(`/internal/v1/users/${userId}`)
      .set('Authorization', `Bearer ${await gateway.sign('identity-service', user(userId))}`);
    return (ifMatch === undefined ? pending : pending.set('If-Match', ifMatch)).send(body);
  }

  /**
   * Reads the payloads of the outbox rows of `user.profile-updated.v1` of an account, oldest first.
   *
   * @param userId - The account.
   * @returns The payloads.
   */
  async function profileEvents(userId: string): Promise<Record<string, unknown>[]> {
    const rows = await app.get(SystemTransactionRunner).run(
      async (tx) =>
        (
          await tx.client.query(
            `select payload from outbox_events
                where event_name = 'user.profile-updated.v1' and payload->>'userId' = $1
                order by created_at, id`,
            [userId],
          )
        ).rows as { payload: Record<string, unknown> }[],
    );
    return rows.map(({ payload }) => payload);
  }

  /**
   * Reads the stored preference columns and version of an account.
   *
   * @param userId - The account.
   * @returns The row.
   */
  async function storedPreferences(userId: string): Promise<Record<string, unknown>> {
    const { rows } = await migrator.query<Record<string, unknown>>(
      `select date_format, week_start, list_density, reduced_motion, single_key_shortcuts, version
         from users where id = $1`,
      [userId],
    );
    return rows[0] ?? {};
  }

  beforeAll(async () => {
    compose(
      'up',
      '--detach',
      '--wait',
      '--wait-timeout',
      '120',
      'postgres',
      'nats',
      'nats-streams',
    );
    const postgresPort = hostPort('postgres', '5432');
    const natsPort = hostPort('nats', '4222');
    const migratorUrl = `postgres://identity_migrator:identity_migrator@127.0.0.1:${postgresPort}/identity`;

    migrator = new pg.Pool({ connectionString: migratorUrl, max: 1 });
    await applyMigrationsBeforePreferences(migrator);
    await migrator.query(
      `insert into users (id, email, name, email_verified_at, version)
       values ($1, 'camille.martin@ateliernord.fr', 'Camille Martin', now(), 2),
              ($2, 'ines.robert@ateliernord.fr', 'Inès Robert', now(), 2),
              ($3, 'hugo.durand@ateliernord.fr', 'Hugo Durand', now(), 2)`,
      [camilleId, inesId, hugoId],
    );
    vi.stubEnv('MIGRATION_DATABASE_URL', migratorUrl);
    await runMigrator();

    vi.stubEnv('PORT', '3010');
    vi.stubEnv('LOG_PRETTY', 'false');
    vi.stubEnv('LOG_LEVEL', 'info');
    vi.stubEnv(
      'DATABASE_URL',
      `postgres://identity_app:identity_app@127.0.0.1:${postgresPort}/identity`,
    );
    vi.stubEnv('NATS_URL', `nats://127.0.0.1:${natsPort}`);
    vi.stubEnv('NATS_USER', 'identity');
    vi.stubEnv('NATS_PASSWORD', 'identity');
    vi.stubEnv('INTERNAL_TOKEN_AUDIENCE', 'identity-service');
    vi.stubEnv(
      'INTERNAL_TOKEN_TRUSTED_ISSUERS',
      JSON.stringify({ 'api-gateway': [apiGateway.publicJwk] }),
    );
    vi.stubEnv('PASSWORD_PEPPER', 'integration-test-password-pepper-preferences-00');
    vi.stubEnv('WEBAUTHN_RP_ID', 'app.cadenway.localhost');
    vi.stubEnv('WEBAUTHN_ORIGINS', 'http://app.cadenway.localhost');

    const config = loadConfig(appConfigSchema);
    app = await createApplication(AppModule, {
      service: 'identity-service',
      config,
      provideConfig: true,
      internalToken: {
        verifier: {
          audience: config.INTERNAL_TOKEN_AUDIENCE,
          trustedIssuers: config.INTERNAL_TOKEN_TRUSTED_ISSUERS,
        },
      },
      logDestination: { write: (): void => undefined },
    });
    await app.init();
    gateway = await InternalTokenSigner.create({
      issuer: 'api-gateway',
      privateJwk: apiGateway.privateJwk,
    });
  }, 240_000);

  afterAll(async () => {
    try {
      await app.close();
      await migrator.end();
    } finally {
      vi.unstubAllEnvs();
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('reads an account stored before migration 0013 with the defaults of the contract', async () => {
    const response = await read(camilleId);

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"2"');
    expect(GetUserResponse.parse(response.body)).toEqual(response.body);
    expect(response.body).toMatchObject({ ...DEFAULTS, version: 2 });
    expect(await storedPreferences(camilleId)).toEqual({
      date_format: 'numeric',
      week_start: 'monday',
      list_density: 'standard',
      reduced_motion: false,
      single_key_shortcuts: true,
      version: 2,
    });
  });

  it.each([
    [{ dateFormat: 'abbreviated' }],
    [{ weekStart: 'saturday' }],
    [{ listDensity: 'comfortable' }],
    [{ reducedMotion: true }],
    [{ singleKeyShortcuts: false }],
  ])('saves %o alone with the next version, keeps the others and emits nothing', async (change) => {
    const before = (await read(camilleId)).body as Record<string, unknown> & { version: number };

    const response = await patch(camilleId, change, `"${String(before.version)}"`);

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe(`"${String(before.version + 1)}"`);
    expect(UpdateUserResponse.parse(response.body)).toEqual(response.body);
    expect(response.body).toEqual({ ...before, ...change, version: before.version + 1 });
    expect((await read(camilleId)).body).toEqual(response.body);
    expect(await profileEvents(camilleId)).toEqual([]);
  });

  it('answers 200 with the same version and emits nothing for preferences already saved', async () => {
    const saved = { dateFormat: 'abbreviated', weekStart: 'saturday', singleKeyShortcuts: false };
    expect((await patch(camilleId, saved)).status).toBe(200);
    const before = (await read(camilleId)).body as Record<string, unknown> & { version: number };

    const response = await patch(camilleId, saved);

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe(`"${String(before.version)}"`);
    expect(UpdateUserResponse.parse(response.body)).toEqual(response.body);
    expect(response.body).toEqual(before);
    expect(await profileEvents(camilleId)).toEqual([]);
  });

  it('refuses a preference change from a stale version with 412 and the current one', async () => {
    const stale = await patch(inesId, { listDensity: 'compact' }, '"1"');

    expect(stale.status).toBe(412);
    expect(stale.body).toMatchObject({ code: 'request.version-mismatch', details: { version: 2 } });
    expect(await storedPreferences(inesId)).toMatchObject({ list_density: 'standard', version: 2 });
  });

  it.each([
    [{ dateFormat: null }],
    [{ dateFormat: 'long' }],
    [{ weekStart: 'friday' }],
    [{ listDensity: null }],
    [{ listDensity: 'dense' }],
    [{ reducedMotion: null }],
    [{ singleKeyShortcuts: 'false' }],
  ])('refuses %o with 400 request.invalid and changes nothing', async (body) => {
    const response = await patch(inesId, body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'request.invalid',
      details: { issues: [{ in: 'body', path: Object.keys(body)[0] }] },
    });
    expect(await storedPreferences(inesId)).toEqual({
      date_format: 'numeric',
      week_start: 'monday',
      list_density: 'standard',
      reduced_motion: false,
      single_key_shortcuts: true,
      version: 2,
    });
  });

  it('takes one next version for a mixed patch and names only the profile members in its event', async () => {
    const response = await patch(
      hugoId,
      { jobTitle: 'Développeur', weekStart: 'sunday', reducedMotion: true },
      '"2"',
    );

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"3"');
    expect(UpdateUserResponse.parse(response.body)).toEqual(response.body);
    expect(response.body).toMatchObject({
      ...DEFAULTS,
      jobTitle: 'Développeur',
      weekStart: 'sunday',
      reducedMotion: true,
      version: 3,
    });
    const events = await profileEvents(hugoId);
    expect(events).toEqual([
      {
        id: expect.any(String) as unknown,
        occurredAt: expect.any(String) as unknown,
        organizationId: null,
        actor: { type: 'user', id: hugoId },
        version: 3,
        userId: hugoId,
        name: 'Hugo Durand',
        displayName: null,
        jobTitle: 'Développeur',
        timeZone: 'Europe/Paris',
        language: 'fr',
        changed: ['jobTitle'],
      },
    ]);
  });

  it('keeps an out-of-choice value out of the table', async () => {
    for (const [column, value] of [
      ['date_format', 'long'],
      ['week_start', 'friday'],
      ['list_density', 'dense'],
    ] as const) {
      await expect(
        migrator.query(`update users set ${column} = $1 where id = $2`, [value, inesId]),
      ).rejects.toMatchObject({ code: '23514', constraint: `users_${column}_check` });
    }
  });
});
