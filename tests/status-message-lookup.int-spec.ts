import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { LookupStatusMessagesInternalResponse } from '@cadenway/contracts/validators/internal/identity-service';
import { createApplication, InternalTokenSigner, loadConfig } from '@cadenway/nest-common';
import type {
  Ed25519PrivateJwk,
  Ed25519PublicJwk,
  InternalTokenClaims,
} from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { appConfigSchema } from '../src/config/app-config.js';
import { configurePrivateHttpPolicies } from '../src/infrastructure/private-http-policies.js';

// `POST /internal/v1/status-messages/lookup` (the status messages of the members the gateway
// lists for `GET /v1/members`) on the service as main.ts assembles it, against a disposable
// PostgreSQL and NATS started from compose.dev.yaml (see service-wiring.int-spec.ts): the internal
// token it accepts, `Cache-Control: no-store` on every answer, the body it refuses, unknown and
// repeated accounts, the expiry and the unreadable row read as `null` at the same version, and 100
// accounts at once. Every 200 is validated with the generated validator of `@cadenway/contracts`.
// The accounts are written by the migrator role, as verified accounts of the mockup, and none
// belongs to the copy of the memberships: the route does not consult it.

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the other specs and from any developer stack. */
const project = `cadenway-identity-service-status-lookup-test-${String(process.pid)}`;

/** Camille Martin (CM), of Atelier Nord, the member who reads the list. */
const camilleId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** Inès Robert (IR), of Atelier Nord, "En réunion" for the Sprint 14 review. */
const inesId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** Hugo Dupont (HD), of Atelier Nord, "Concentration" that never clears. */
const hugoId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b32';

/** Léa Petit (LP), of Atelier Nord, whose stored text breaks a rule of the domain. */
const leaId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b33';

/** Atelier Nord, the organization of the request. */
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

describe('identity-service status message lookup', () => {
  const apiGateway = keyPair('test-api-gateway');
  const notificationService = keyPair('test-notification-service');
  let app: NestExpressApplication;
  let gateway: InternalTokenSigner;
  let notification: InternalTokenSigner;
  let migrator: pg.Pool;

  /**
   * Calls the lookup, by default as the gateway for Camille in Atelier Nord.
   *
   * @param body - The body sent as is.
   * @param options - The signer and the claims of the token, or no token at all.
   * @returns The response.
   */
  async function lookup(
    body: unknown,
    options: {
      readonly signer?: InternalTokenSigner;
      readonly claims?: InternalTokenClaims;
      readonly withoutToken?: boolean;
    } = {},
  ): Promise<Response> {
    const pending = request(app.getHttpServer()).post('/internal/v1/status-messages/lookup');
    if (options.withoutToken !== true) {
      const claims: InternalTokenClaims = options.claims ?? {
        actor: { type: 'user', id: camilleId },
        organizationId: atelierNordId,
      };
      pending.set(
        'Authorization',
        `Bearer ${await (options.signer ?? gateway).sign('identity-service', claims)}`,
      );
    }
    return pending.send(body as object);
  }

  /**
   * Parses a 200 with the generated validator and indexes its items by account.
   *
   * @param response - The response.
   * @returns The items, by `userId`.
   */
  function itemsOf(response: Response): Map<string, unknown> {
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const { items } = LookupStatusMessagesInternalResponse.parse(response.body);
    return new Map(items.map((item) => [item.userId, item]));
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
              ($3, 'hugo.dupont@ateliernord.fr', 'Hugo Dupont', now(), 2, 'Europe/Paris'),
              ($4, 'lea.petit@ateliernord.fr', 'Léa Petit', now(), 2, 'Europe/Paris')`,
      [camilleId, inesId, hugoId, leaId],
    );
    await migrator.query(
      `update users set status_message_icon = 'users', status_message_text = 'En réunion',
         status_message_clear_after = '1-hour', status_message_clears_at = now() + interval '1 hour',
         status_message_version = 4
       where id = $1`,
      [inesId],
    );
    await migrator.query(
      `update users set status_message_icon = 'headphones', status_message_text = 'Concentration',
         status_message_clear_after = 'never', status_message_clears_at = null,
         status_message_version = 2
       where id = $1`,
      [hugoId],
    );
    // A text of invisible characters only, as a row of a laxer rule or written by hand would be:
    // the checks of `users` do not read texts.
    await migrator.query(
      `update users set status_message_icon = 'chat', status_message_text = $2,
         status_message_clear_after = 'never', status_message_clears_at = null,
         status_message_version = 3
       where id = $1`,
      [leaId, String.fromCharCode(0x200b, 0x200b)],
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
      JSON.stringify({
        'api-gateway': [apiGateway.publicJwk],
        'notification-service': [notificationService.publicJwk],
      }),
    );
    vi.stubEnv('PASSWORD_PEPPER', 'integration-test-password-pepper-lookup-000000');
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
    configurePrivateHttpPolicies(app);
    await app.init();
    gateway = await InternalTokenSigner.create({
      issuer: 'api-gateway',
      privateJwk: apiGateway.privateJwk,
    });
    notification = await InternalTokenSigner.create({
      issuer: 'notification-service',
      privateJwk: notificationService.privateJwk,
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

  it('reads the message and version of each account, without consulting the memberships', async () => {
    const { rows } = await migrator.query<{ count: number }>(
      'select count(*)::int as count from memberships',
    );
    expect(rows).toEqual([{ count: 0 }]);

    const items = itemsOf(await lookup({ userIds: [camilleId, inesId, hugoId] }));

    expect(items.size).toBe(3);
    expect(items.get(camilleId)).toEqual({ userId: camilleId, statusMessage: null, version: 0 });
    expect(items.get(inesId)).toEqual({
      userId: inesId,
      statusMessage: {
        icon: 'users',
        text: 'En réunion',
        clearAfter: '1-hour',
        clearsAt: expect.stringMatching(/Z$/u) as unknown,
      },
      version: 4,
    });
    expect(items.get(hugoId)).toEqual({
      userId: hugoId,
      statusMessage: {
        icon: 'headphones',
        text: 'Concentration',
        clearAfter: 'never',
        clearsAt: null,
      },
      version: 2,
    });
  });

  it('answers an empty list with no item', async () => {
    const response = await lookup({ userIds: [] });

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(LookupStatusMessagesInternalResponse.parse(response.body)).toEqual({ items: [] });
  });

  it('omits unknown accounts and gives one item per repeated or case-equivalent id', async () => {
    const items = itemsOf(
      await lookup({
        userIds: [randomUUID(), hugoId, hugoId.toUpperCase(), hugoId, randomUUID()],
      }),
    );

    expect([...items.keys()]).toEqual([hugoId]);
    expect(
      LookupStatusMessagesInternalResponse.parse((await lookup({ userIds: [hugoId, hugoId] })).body)
        .items,
    ).toHaveLength(1);
  });

  it('reads a message whose clearsAt has passed as null at the same version, writing nothing', async () => {
    await migrator.query(
      `update users set status_message_clears_at = now() - interval '1 second' where id = $1`,
      [inesId],
    );

    const items = itemsOf(await lookup({ userIds: [inesId] }));

    expect(items.get(inesId)).toEqual({ userId: inesId, statusMessage: null, version: 4 });
    const { rows } = await migrator.query(
      `select status_message_text, status_message_version from users where id = $1`,
      [inesId],
    );
    expect(rows).toEqual([{ status_message_text: 'En réunion', status_message_version: 4 }]);
  });

  it('reads a stored text without a visible character as absent, at its version', async () => {
    const items = itemsOf(await lookup({ userIds: [leaId, hugoId] }));

    expect(items.get(leaId)).toEqual({ userId: leaId, statusMessage: null, version: 3 });
    expect(items.get(hugoId)).toMatchObject({ statusMessage: { text: 'Concentration' } });
  });

  it('answers the other accounts when one row breaks the version rule, which the owner read still refuses', async () => {
    // A whole valid message stored at version 0, as a hand-corrupted row would be: the checks of
    // `users` allow it, the restore refuses it.
    const { rows } = await migrator.query<{ id: string }>(
      `insert into users (email, name, email_verified_at, status_message_icon, status_message_text,
                          status_message_clear_after, status_message_version)
       values ('corrupted@ateliernord.fr', 'Corrupted Row', now(), 'chat', 'En réunion', 'never', 0)
       returning id`,
    );
    const corruptedId = rows[0]?.id ?? '';

    const items = itemsOf(await lookup({ userIds: [camilleId, corruptedId, hugoId] }));

    expect(items.size).toBe(3);
    expect(items.get(corruptedId)).toEqual({
      userId: corruptedId,
      statusMessage: null,
      version: 0,
    });
    expect(items.get(camilleId)).toEqual({ userId: camilleId, statusMessage: null, version: 0 });
    expect(items.get(hugoId)).toMatchObject({
      statusMessage: { text: 'Concentration' },
      version: 2,
    });
    const ownRead = await request(app.getHttpServer())
      .get(`/internal/v1/users/${corruptedId}/status-message`)
      .set(
        'Authorization',
        `Bearer ${await gateway.sign('identity-service', {
          actor: { type: 'user', id: corruptedId },
          organizationId: null,
        })}`,
      );
    expect(ownRead.status).toBe(500);
  });

  it('reads a message stored with a clearsAt after year 9999 as absent, without failing the batch', async () => {
    // PostgreSQL stores the instant and the checks of `users` allow it; the contract cannot write it.
    const { rows } = await migrator.query<{ id: string }>(
      `insert into users (email, name, email_verified_at, status_message_icon, status_message_text,
                          status_message_clear_after, status_message_clears_at, status_message_version)
       values ('far-future@ateliernord.fr', 'Far Future', now(), 'chat', 'En réunion', 'today',
               '10000-01-01T00:00:00Z', 5)
       returning id`,
    );
    const farFutureId = rows[0]?.id ?? '';

    const items = itemsOf(await lookup({ userIds: [farFutureId, hugoId] }));

    expect(items.get(farFutureId)).toEqual({
      userId: farFutureId,
      statusMessage: null,
      version: 5,
    });
    expect(items.get(hugoId)).toMatchObject({ statusMessage: { text: 'Concentration' } });
  });

  it('keeps a malformed JSON body private', async () => {
    const response = await request(app.getHttpServer())
      .post('/internal/v1/status-messages/lookup')
      .set(
        'Authorization',
        `Bearer ${await gateway.sign('identity-service', {
          actor: { type: 'user', id: camilleId },
          organizationId: atelierNordId,
        })}`,
      )
      .set('Content-Type', 'application/json')
      .send('{"userIds": [');

    expect(response.status).toBe(400);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('reads 100 accounts at once', async () => {
    const { rows } = await migrator.query<{ id: string }>(
      `insert into users (email, name, email_verified_at, status_message_icon, status_message_text,
                          status_message_clear_after, status_message_version)
       select 'member-' || n || '@ateliernord.fr', 'Member ' || n, now(), 'coffee', 'Pause',
              'never', n
         from generate_series(1, 97) as n
       returning id`,
    );
    const userIds = [...rows.map(({ id }) => id), camilleId, hugoId, leaId];
    expect(userIds).toHaveLength(100);

    const items = itemsOf(await lookup({ userIds }));

    expect(items.size).toBe(100);
    expect(items.get(rows[96]?.id ?? '')).toEqual({
      userId: rows[96]?.id,
      statusMessage: { icon: 'coffee', text: 'Pause', clearAfter: 'never', clearsAt: null },
      version: 97,
    });
  });

  it.each([
    ['101 ids', { userIds: Array.from({ length: 101 }, () => randomUUID()) }],
    ['an id that is not a UUID', { userIds: ['CM'] }],
    ['no userIds', {}],
    ['another member', { userIds: [camilleId], organizationId: atelierNordId }],
  ])('refuses %s with 400 request.invalid', async (_case: string, body: object) => {
    const response = await lookup(body);

    expect(response.status).toBe(400);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({ code: 'request.invalid' });
  });

  it('refuses a call without a token, another issuer, another actor or no organization', async () => {
    const missing = await lookup({ userIds: [camilleId] }, { withoutToken: true });
    const wrongIssuer = await lookup(
      { userIds: [camilleId] },
      {
        signer: notification,
        claims: { actor: { type: 'user', id: camilleId }, organizationId: atelierNordId },
      },
    );
    const wrongActor = await lookup(
      { userIds: [camilleId] },
      { claims: { actor: { type: 'system', id: 'api-gateway' }, organizationId: atelierNordId } },
    );
    const withoutOrganization = await lookup(
      { userIds: [camilleId] },
      { claims: { actor: { type: 'user', id: camilleId }, organizationId: null } },
    );

    expect(missing.status).toBe(401);
    expect(missing.body).toMatchObject({ code: 'auth.token-missing' });
    expect(wrongIssuer.status).toBe(403);
    expect(wrongIssuer.body).toMatchObject({ code: 'auth.issuer-not-allowed' });
    expect(wrongActor.status).toBe(403);
    expect(wrongActor.body).toMatchObject({ code: 'auth.actor-not-allowed' });
    expect(withoutOrganization.status).toBe(403);
    expect(withoutOrganization.body).toMatchObject({ code: 'auth.organization-required' });
    for (const response of [missing, wrongIssuer, wrongActor, withoutOrganization]) {
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('appends no event', async () => {
    const rows = await app
      .get(SystemTransactionRunner)
      .run(
        async (tx) =>
          (await tx.client.query('select count(*)::int as count from outbox_events')).rows,
      );

    expect(rows).toEqual([{ count: 0 }]);
  });
});
