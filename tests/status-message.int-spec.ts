import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { userStatusMessageChangedV1Schema } from '@cadenway/contracts/events/identity-service';
import {
  GetStatusMessageInternalResponse,
  SetStatusMessageInternalResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import { createApplication, InternalTokenSigner, loadConfig } from '@cadenway/nest-common';
import type {
  Ed25519PrivateJwk,
  Ed25519PublicJwk,
  InternalTokenClaims,
} from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { appConfigSchema } from '../src/config/app-config.js';
import { SystemStatusMessageUnitOfWork } from '../src/modules/accounts/infrastructure/persistence/drizzle/transactions/status-message/system-status-message.unit-of-work.js';

// The status message of `/internal/v1/users/{userId}/status-message` (`/v1/me/status-message`) on
// the service as main.ts assembles it, against a disposable PostgreSQL and NATS started from
// compose.dev.yaml (see service-wiring.int-spec.ts): `clearsAt` computed from `clearAfter`,
// `If-Match`, `ETag`, the identical save, the computed expiry, the `user.status-message-changed.v1`
// it appends to the outbox and publishes, and the rollback of a failed change. Every response and
// event is validated with the generated validators of `@cadenway/contracts`. The accounts are
// written by the migrator role, as verified accounts of the mockup.

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the other specs and from any developer stack. */
const project = `cadenway-identity-service-status-message-test-${String(process.pid)}`;

/** Camille Martin (CM), of Atelier Nord, in Europe/Paris. */
const camilleId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** Inès Robert, of Atelier Nord, in America/Montreal. */
const inesId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** Hugo Dupont (HD), of Atelier Nord, whose messages never clear. */
const hugoId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b32';

/** Atelier Nord, the organization a token may name and the route ignores. */
const atelierNordId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c0001';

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
 * Reads the subjects a stream holds, with the `admin` user of the `nats-streams` container.
 *
 * @param stream - Name of the stream.
 * @returns The subjects and their message counts.
 */
function streamSubjects(stream: string): Record<string, number> {
  const output = compose(
    'exec',
    '-T',
    'nats-streams',
    'nats',
    'stream',
    'subjects',
    stream,
    '--json',
  );
  return output.trim() === '' ? {} : (JSON.parse(output) as Record<string, number>);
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
 * Applies the migrations with `src/migrate.ts`, as the migration container does.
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

/**
 * The local date and wall clock of an instant in a time zone.
 *
 * @param instant - The instant.
 * @param timeZone - IANA time zone.
 * @returns `YYYY-MM-DD HH:MM`.
 */
function localDateTime(instant: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
  return `${date} ${time}`;
}

describe('identity-service status message', () => {
  const apiGateway = keyPair('test-api-gateway');
  let app: NestExpressApplication;
  let gateway: InternalTokenSigner;
  let migrator: pg.Pool;

  /**
   * Calls a status message route as the gateway, for a signed-in user.
   *
   * @param method - HTTP method.
   * @param userId - The actor.
   * @param options - Body, `If-Match`, `If-None-Match`, the account of the path (the actor by
   * default) and the organization of the token.
   * @returns The response.
   */
  async function call(
    method: 'get' | 'put' | 'delete',
    userId: string,
    options: {
      readonly body?: object;
      readonly ifMatch?: string;
      readonly ifNoneMatch?: string;
      readonly path?: string;
      readonly organizationId?: string;
    } = {},
  ): Promise<Response> {
    const claims: InternalTokenClaims = {
      actor: { type: 'user', id: userId },
      organizationId: options.organizationId ?? null,
    };
    let pending = request(app.getHttpServer())
      [method](`/internal/v1/users/${options.path ?? userId}/status-message`)
      .set('Authorization', `Bearer ${await gateway.sign('identity-service', claims)}`);
    if (options.ifMatch !== undefined) pending = pending.set('If-Match', options.ifMatch);
    if (options.ifNoneMatch !== undefined) {
      pending = pending.set('If-None-Match', options.ifNoneMatch);
    }
    return options.body === undefined ? pending : pending.send(options.body);
  }

  /**
   * Runs a statement in a system transaction of the application role.
   *
   * @param text - SQL text.
   * @param values - Parameters.
   * @returns The rows.
   */
  async function systemQuery<TRow>(text: string, values: unknown[] = []): Promise<TRow[]> {
    return app
      .get(SystemTransactionRunner)
      .run(async (tx) => (await tx.client.query(text, values)).rows as TRow[]);
  }

  /**
   * Reads the payloads of the outbox rows of `user.status-message-changed.v1`, oldest first, each
   * validated by the generated event validator.
   *
   * @returns The payloads.
   */
  async function statusEvents(): Promise<Record<string, unknown>[]> {
    const rows = await systemQuery<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events where event_name = 'user.status-message-changed.v1'
        order by created_at, id`,
    );
    return rows.map(({ payload }) => {
      userStatusMessageChangedV1Schema.parse(payload);
      return payload;
    });
  }

  /**
   * Reads the account version and status message version of an account.
   *
   * @param userId - The account.
   * @returns Both versions.
   */
  async function versionsOf(
    userId: string,
  ): Promise<{ version: number; status_message_version: number }> {
    const { rows } = await migrator.query<{ version: number; status_message_version: number }>(
      'select version, status_message_version from users where id = $1',
      [userId],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('The account is missing.');
    return row;
  }

  /**
   * Writes, as the migrator role, a whole status message of Hugo's account at version 1 whose text
   * has no visible character, as a row of a laxer rule or written by hand would be: the checks of
   * `users` do not read texts.
   */
  async function seedUnreadableMessage(): Promise<void> {
    await migrator.query(
      `update users set status_message_icon = 'headphones', status_message_text = $2,
         status_message_clear_after = 'never', status_message_clears_at = null,
         status_message_version = 1
       where id = $1`,
      [hugoId, String.fromCharCode(0x200b, 0x200b, 0x200b)],
    );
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

    vi.stubEnv('MIGRATION_DATABASE_URL', migratorUrl);
    await runMigrator();
    migrator = new pg.Pool({ connectionString: migratorUrl, max: 1 });
    await migrator.query(
      `insert into users (id, email, name, email_verified_at, version, time_zone)
       values ($1, 'camille.martin@ateliernord.fr', 'Camille Martin', now(), 2, 'Europe/Paris'),
              ($2, 'ines.robert@ateliernord.fr', 'Inès Robert', now(), 2, 'America/Montreal'),
              ($3, 'hugo.dupont@ateliernord.fr', 'Hugo Dupont', now(), 2, 'Europe/Paris')`,
      [camilleId, inesId, hugoId],
    );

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
    vi.stubEnv('PASSWORD_PEPPER', 'integration-test-password-pepper-status-000000');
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
  });

  afterAll(async () => {
    try {
      await app.close();
      await migrator.end();
    } finally {
      vi.unstubAllEnvs();
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('reads no message at version 0 for an account that never set one', async () => {
    const response = await call('get', camilleId);

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"0"');
    expect(GetStatusMessageInternalResponse.parse(response.body)).toEqual({
      statusMessage: null,
      version: 0,
    });
  });

  it('saves a trimmed message cleared 1 hour later, with version 1, and appends its event', async () => {
    const before = Date.now();
    const response = await call('put', camilleId, {
      body: { icon: 'users', text: '  En réunion ', clearAfter: '1-hour' },
      ifMatch: '"0"',
    });
    const after = Date.now();

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"1"');
    const body = SetStatusMessageInternalResponse.parse(response.body);
    expect(body).toEqual({
      statusMessage: {
        icon: 'users',
        text: 'En réunion',
        clearAfter: '1-hour',
        clearsAt: expect.stringMatching(/Z$/u) as unknown,
      },
      version: 1,
    });
    const clearsAt = Date.parse(body.statusMessage?.clearsAt ?? '');
    expect(clearsAt).toBeGreaterThanOrEqual(before + 3_600_000);
    expect(clearsAt).toBeLessThanOrEqual(after + 3_600_000);
    expect(await statusEvents()).toEqual([
      {
        id: expect.any(String) as unknown,
        occurredAt: expect.any(String) as unknown,
        organizationId: null,
        actor: { type: 'user', id: camilleId },
        version: 1,
        userId: camilleId,
        statusMessage: body.statusMessage,
      },
    ]);
    expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 1 });

    const read = await call('get', camilleId);
    expect(read.headers.etag).toBe('"1"');
    expect(GetStatusMessageInternalResponse.parse(read.body)).toEqual(body);
  });

  it('clears a message of today at the start of the next day in the time zone of the profile', async () => {
    const before = new Date();
    const camille = await call('put', camilleId, {
      body: { icon: 'house', text: 'Télétravail', clearAfter: 'today' },
    });
    const ines = await call('put', inesId, {
      body: { icon: 'house', text: 'Télétravail', clearAfter: 'today' },
    });

    for (const [response, timeZone] of [
      [camille, 'Europe/Paris'],
      [ines, 'America/Montreal'],
    ] as const) {
      expect(response.status).toBe(200);
      const clearsAt = new Date(
        SetStatusMessageInternalResponse.parse(response.body).statusMessage?.clearsAt ?? '',
      );
      expect(clearsAt.getTime()).toBeGreaterThan(before.getTime());
      expect(clearsAt.getTime() - before.getTime()).toBeLessThanOrEqual(25 * 3_600_000);
      expect(localDateTime(clearsAt, timeZone).endsWith(' 00:00')).toBe(true);
      expect(localDateTime(clearsAt, timeZone) > localDateTime(before, timeZone)).toBe(true);
    }
    expect(camille.body).toMatchObject({ version: 2 });
    expect(ines.body).toMatchObject({ version: 1 });
  });

  it('answers an identical save with the same version and appends nothing', async () => {
    // A message that never clears, so that both saves compute the same clearsAt whatever the clock.
    const first = await call('put', hugoId, {
      body: { icon: 'headphones', text: 'Concentration', clearAfter: 'never' },
      ifMatch: '"0"',
    });
    const before = await statusEvents();
    const response = await call('put', hugoId, {
      body: { icon: 'headphones', text: ' Concentration  ', clearAfter: 'never' },
      ifMatch: '"1"',
    });

    expect(first.status).toBe(200);
    expect(first.headers.etag).toBe('"1"');
    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"1"');
    expect(SetStatusMessageInternalResponse.parse(response.body)).toEqual({
      statusMessage: {
        icon: 'headphones',
        text: 'Concentration',
        clearAfter: 'never',
        clearsAt: null,
      },
      version: 1,
    });
    expect(await statusEvents()).toEqual(before);
    expect(await versionsOf(hugoId)).toEqual({ version: 2, status_message_version: 1 });
  });

  it('refuses a stale If-Match with the current version, changing and appending nothing', async () => {
    const before = await statusEvents();
    const stalePut = await call('put', camilleId, {
      body: { icon: 'coffee', text: 'Pause', clearAfter: '30-minutes' },
      ifMatch: '"1"',
    });
    const staleDelete = await call('delete', camilleId, { ifMatch: '"3"' });

    for (const response of [stalePut, staleDelete]) {
      expect(response.status).toBe(412);
      expect(response.body).toMatchObject({
        code: 'request.version-mismatch',
        details: { version: 2 },
      });
    }
    expect(await statusEvents()).toEqual(before);
    expect((await call('get', camilleId)).body).toMatchObject({
      statusMessage: { icon: 'house' },
      version: 2,
    });
  });

  it('refuses a well-formed If-Match beyond the safe integers with 412 and the current version', async () => {
    const before = await statusEvents();
    const put = await call('put', camilleId, {
      body: { icon: 'coffee', text: 'Pause', clearAfter: 'never' },
      ifMatch: '"9007199254740993"',
    });
    const remove = await call('delete', camilleId, { ifMatch: '"9007199254740993"' });

    for (const response of [put, remove]) {
      expect(response.status).toBe(412);
      expect(response.body).toMatchObject({
        code: 'request.version-mismatch',
        details: { version: 2 },
      });
    }
    expect(await statusEvents()).toEqual(before);
    expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 2 });
  });

  it.each(['two', '*', 'W/"2"', '"02"', '"2", "3"', '2'])(
    'refuses the malformed If-Match %j',
    async (ifMatch: string) => {
      const put = await call('put', camilleId, {
        body: { icon: 'coffee', text: 'Pause', clearAfter: 'never' },
        ifMatch,
      });
      const remove = await call('delete', camilleId, { ifMatch });

      for (const response of [put, remove]) {
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({
          code: 'request.invalid',
          details: { issues: [{ in: 'header', path: 'If-Match', code: 'invalid_format' }] },
        });
      }
      expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 2 });
    },
  );

  it.each([
    ['a text of 81 UTF-16 code units', { icon: 'chat', text: 'a'.repeat(81), clearAfter: 'never' }],
    [
      'a text of 41 emoji, 82 UTF-16 code units',
      { icon: 'chat', text: '🙂'.repeat(41), clearAfter: 'never' },
    ],
    ['a text on two lines', { icon: 'chat', text: 'En\nréunion', clearAfter: 'never' }],
    ['a blank text', { icon: 'chat', text: '   ', clearAfter: 'never' }],
    ['an unknown pictogram', { icon: 'rocket', text: 'En réunion', clearAfter: 'never' }],
    ['an unknown choice', { icon: 'chat', text: 'En réunion', clearAfter: 'tomorrow' }],
    ['a missing choice', { icon: 'chat', text: 'En réunion' }],
    [
      'a clearsAt of the client',
      { icon: 'chat', text: 'En réunion', clearAfter: 'never', clearsAt: null },
    ],
  ])('refuses %s as request.invalid', async (_case: string, body: object) => {
    const response = await call('put', camilleId, { body });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ code: 'request.invalid' });
    expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 2 });
  });

  it('refuses an unpaired surrogate with one issue on text, before any write', async () => {
    const before = await statusEvents();
    const response = await call('put', camilleId, {
      body: {
        icon: 'chat',
        text: `En réunion ${String.fromCharCode(0xd83d)}`,
        clearAfter: 'never',
      },
      ifMatch: '"2"',
    });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'request.invalid',
      details: { issues: [expect.objectContaining({ in: 'body', path: 'text' }) as unknown] },
    });
    expect(await statusEvents()).toEqual(before);
    expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 2 });
  });

  it('accepts 80 UTF-16 code units, emoji included', async () => {
    const response = await call('put', inesId, {
      body: { icon: 'chat', text: '🙂'.repeat(40), clearAfter: 'never' },
    });

    expect(response.status).toBe(200);
    expect(SetStatusMessageInternalResponse.parse(response.body)).toEqual({
      statusMessage: { icon: 'chat', text: '🙂'.repeat(40), clearAfter: 'never', clearsAt: null },
      version: 2,
    });
  });

  it('answers not found for the message of another account and of an unknown one', async () => {
    const unknownId = '019a5f3c-8d2e-7c4a-9b1f-ffffffffffff';
    const responses = [
      await call('get', inesId, { path: camilleId }),
      await call('put', inesId, {
        path: camilleId,
        body: { icon: 'chat', text: 'Disponible', clearAfter: 'never' },
        ifMatch: '"2"',
      }),
      await call('delete', inesId, { path: camilleId, ifMatch: '"2"' }),
      await call('get', unknownId),
      await call('put', unknownId, {
        body: { icon: 'chat', text: 'Disponible', clearAfter: 'never' },
      }),
      await call('delete', unknownId),
    ];

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ code: 'user.not-found' });
      expect(response.headers.etag ?? '').not.toMatch(/^"[0-9]+"$/u);
    }
    expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 2 });
  });

  it('ignores the organization a token names', async () => {
    const response = await call('get', camilleId, { organizationId: atelierNordId });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ version: 2 });
  });

  it('clears the message with 204, the next version as ETag and a null event, then nothing more', async () => {
    const cleared = await call('delete', camilleId, { ifMatch: '"2"' });
    const again = await call('delete', camilleId);

    expect(cleared.status).toBe(204);
    expect(cleared.headers.etag).toBe('"3"');
    expect(again.status).toBe(204);
    expect(again.headers.etag).toBe('"3"');
    const events = await statusEvents();
    expect(events.filter(({ userId }) => userId === camilleId).at(-1)).toMatchObject({
      version: 3,
      userId: camilleId,
      statusMessage: null,
    });
    expect(events.filter(({ userId }) => userId === camilleId)).toHaveLength(3);
    expect((await call('get', camilleId)).body).toEqual({ statusMessage: null, version: 3 });
  });

  it('reads an expired message as null at the same version, never as a 304, emitting nothing at the expiry', async () => {
    const saved = await call('put', camilleId, {
      body: { icon: 'coffee', text: 'Pause', clearAfter: '30-minutes' },
      ifMatch: '"3"',
    });
    expect(saved.body).toMatchObject({ version: 4 });
    const fresh = await call('get', camilleId, { ifNoneMatch: '"4"' });
    expect(fresh.status).toBe(200);
    expect(fresh.body).toMatchObject({ statusMessage: { text: 'Pause' }, version: 4 });
    const before = await statusEvents();
    await migrator.query(
      `update users set status_message_clears_at = now() - interval '1 second' where id = $1`,
      [camilleId],
    );

    const read = await call('get', camilleId, { ifNoneMatch: '"4"' });
    const cleared = await call('delete', camilleId, { ifMatch: '"4"' });

    expect(read.status).toBe(200);
    expect(read.headers.etag).toBe('"4"');
    expect(GetStatusMessageInternalResponse.parse(read.body)).toEqual({
      statusMessage: null,
      version: 4,
    });
    expect(cleared.status).toBe(204);
    expect(cleared.headers.etag).toBe('"4"');
    expect(await statusEvents()).toEqual(before);
    expect(await versionsOf(camilleId)).toEqual({ version: 2, status_message_version: 4 });
  });

  it('matches an If-Match read before the expiry and saves the same message as a change', async () => {
    const response = await call('put', camilleId, {
      body: { icon: 'coffee', text: 'Pause', clearAfter: '30-minutes' },
      ifMatch: '"4"',
    });

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"5"');
    expect(SetStatusMessageInternalResponse.parse(response.body)).toMatchObject({
      statusMessage: { icon: 'coffee', text: 'Pause', clearAfter: '30-minutes' },
      version: 5,
    });
    expect((await statusEvents()).at(-1)).toMatchObject({ version: 5, userId: camilleId });
  });

  it('never moves the account version, its ETag on GET /internal/v1/users/{userId}', async () => {
    const response = await request(app.getHttpServer())
      .get(`/internal/v1/users/${camilleId}`)
      .set(
        'Authorization',
        `Bearer ${await gateway.sign('identity-service', {
          actor: { type: 'user', id: camilleId },
          organizationId: null,
        })}`,
      );

    expect(response.status).toBe(200);
    expect(response.headers.etag).toBe('"2"');
  });

  it('reads a stored text without a visible character as absent, and lets the next save replace it', async () => {
    await seedUnreadableMessage();
    const before = await statusEvents();

    const read = await call('get', hugoId);
    const saved = await call('put', hugoId, {
      body: { icon: 'headphones', text: 'Concentration', clearAfter: 'never' },
      ifMatch: '"1"',
    });

    expect(read.status).toBe(200);
    expect(read.headers.etag).toBe('"1"');
    expect(GetStatusMessageInternalResponse.parse(read.body)).toEqual({
      statusMessage: null,
      version: 1,
    });
    expect(saved.status).toBe(200);
    expect(saved.headers.etag).toBe('"2"');
    expect(SetStatusMessageInternalResponse.parse(saved.body)).toMatchObject({
      statusMessage: { text: 'Concentration' },
      version: 2,
    });
    expect((await statusEvents()).slice(before.length)).toMatchObject([
      { userId: hugoId, version: 2, statusMessage: { text: 'Concentration' } },
    ]);
  });

  it('clears a stored text without a visible character, with the next version and its event', async () => {
    await seedUnreadableMessage();
    const before = await statusEvents();

    const read = await call('get', hugoId);
    const cleared = await call('delete', hugoId, { ifMatch: '"1"' });
    const again = await call('delete', hugoId);

    expect(GetStatusMessageInternalResponse.parse(read.body)).toEqual({
      statusMessage: null,
      version: 1,
    });
    expect(cleared.status).toBe(204);
    expect(cleared.headers.etag).toBe('"2"');
    expect(again.status).toBe(204);
    expect(again.headers.etag).toBe('"2"');
    expect((await statusEvents()).slice(before.length)).toMatchObject([
      { userId: hugoId, version: 2, statusMessage: null },
    ]);
    const { rows } = await migrator.query(
      `select status_message_icon, status_message_text, status_message_clear_after,
              status_message_clears_at, status_message_version, version
         from users where id = $1`,
      [hugoId],
    );
    expect(rows).toEqual([
      {
        status_message_icon: null,
        status_message_text: null,
        status_message_clear_after: null,
        status_message_clears_at: null,
        status_message_version: 2,
        version: 2,
      },
    ]);
  });

  it('refuses a stored clearsAt that does not match the clearAfter choice', async () => {
    await expect(
      migrator.query(`update users set status_message_clear_after = 'never' where id = $1`, [
        camilleId,
      ]),
    ).rejects.toThrow(/users_status_message_clears_at_check/u);
    await expect(
      migrator.query(`update users set status_message_icon = null where id = $1`, [camilleId]),
    ).rejects.toThrow(/users_status_message_members_together/u);
  });

  it('rolls back the message and its event when the work fails', async () => {
    const unitOfWork = new SystemStatusMessageUnitOfWork(
      app.get(SystemTransactionRunner),
      app.get(OutboxWriter),
      app.get(OutboxRelay),
    );
    const before = await statusEvents();

    await expect(
      unitOfWork.run(async (store) => {
        const loaded = await store.lock(inesId);
        if (loaded === null) throw new Error('The account of Inès Robert is missing.');
        const change = loaded.clear(new Date());
        if (change.changed === null) throw new Error('Inès Robert has no current message.');
        await store.save(loaded, change.statusMessage);
        await store.appendChanged(change.changed);
        throw new Error('the work fails after its writes');
      }),
    ).rejects.toThrow('the work fails after its writes');

    expect(await versionsOf(inesId)).toEqual({ version: 2, status_message_version: 2 });
    expect(await statusEvents()).toEqual(before);
  });

  it('saves and reads an expanded pictogram and appends it to the event', async () => {
    const before = await statusEvents();
    const current = await call('get', hugoId);
    const currentVersion = GetStatusMessageInternalResponse.parse(current.body).version;
    const saved = await call('put', hugoId, {
      body: { icon: 'trophy', text: 'Celebration', clearAfter: 'never' },
      ifMatch: `"${String(currentVersion)}"`,
    });

    expect(saved.status).toBe(200);
    expect(saved.headers.etag).toBe(`"${String(currentVersion + 1)}"`);
    const body = SetStatusMessageInternalResponse.parse(saved.body);
    expect(body).toEqual({
      statusMessage: {
        icon: 'trophy',
        text: 'Celebration',
        clearAfter: 'never',
        clearsAt: null,
      },
      version: currentVersion + 1,
    });

    const read = await call('get', hugoId);
    expect(read.status).toBe(200);
    expect(read.headers.etag).toBe(`"${String(currentVersion + 1)}"`);
    expect(GetStatusMessageInternalResponse.parse(read.body)).toEqual(body);
    expect((await statusEvents()).slice(before.length)).toMatchObject([
      { userId: hugoId, version: currentVersion + 1, statusMessage: body.statusMessage },
    ]);
  });

  it('publishes the changes on evt.user.status-message-changed.v1', async () => {
    await vi.waitFor(
      async () => {
        app.get(OutboxRelay).wake();
        const pending = await systemQuery<{ count: number }>(
          `select count(*)::int as count from outbox_events where status <> 'sent'`,
        );
        expect(pending).toEqual([{ count: 0 }]);
      },
      { timeout: 15_000, interval: 250 },
    );

    expect(streamSubjects('EVENTS')).toEqual({
      'evt.user.status-message-changed.v1': (await statusEvents()).length,
    });
  });
});
