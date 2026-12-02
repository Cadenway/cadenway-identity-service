import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { SESSION_ORGANIZATION_CHANGED_V1 } from '@cadenway/contracts/events/identity-service';
import type {
  DeletedOrganizationPage,
  SearchMembership,
} from '@cadenway/contracts/types/internal/organization-service';
import {
  createApplication,
  InternalTokenSigner,
  loadConfig,
  runWithOrganizationContext,
} from '@cadenway/nest-common';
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
import { ApplyOrganizationDeleted } from '../src/modules/organization-deletions/application/use-cases/commands/organization-deletion/apply-organization-deleted/apply-organization-deleted.use-case.js';
import { RecoverDeletedOrganizations } from '../src/modules/organization-deletions/application/use-cases/commands/organization-deletion/recover-deleted-organizations/recover-deleted-organizations.use-case.js';
import { FindOwnedOrganizations } from '../src/modules/memberships/public/membership/find-owned-organizations.js';
import { OpenSession } from '../src/modules/sessions/public/session/open-session.js';
import { startOrganizationMembershipAuthority } from './support/organization-membership.fixture.js';

// The deletion of an organization (contract 0.56.0) on the service as main.ts assembles it, with
// IDENTITY_ORGANIZATION_DELETION_ENABLED on, against a disposable PostgreSQL and NATS started from
// compose.dev.yaml, whose NATS grants hold the three durable consumers: the clearing of the session
// contexts at the scheduling, the order of the transitions by deletionSequence, the fence of the
// personal API tokens by apiTokenGeneration, the erasure at the final deletion and the drop of
// every later event, and the recovery of a missed deletion from the export of organization-service.
// The events are published with the `admin` user of the `nats-streams` container, as the outbox
// relay of organization-service would.

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the other specs and from any developer stack. */
const project = `cadenway-identity-service-organization-deletion-test-${String(process.pid)}`;

/** The organizations of the specs. */
const organizations = {
  atelierNord: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f',
  studioSud: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b40',
  studioPivot: '019a5f40-2b6d-7e1a-8c3f-5d7e9a1b3c50',
  studioOuest: '019a5f40-2b6d-7e1a-8c3f-5d7e9a1b3c51',
} as const;

/** The accounts of the specs, people of the mockup. */
const people = {
  camille: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30',
  ines: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31',
  lea: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b34',
} as const;

/** The memberships of the specs. */
const members = {
  camilleAtelierNord: '019a6b10-0000-7000-8000-0000000000a1',
  inesAtelierNord: '019a6b10-0000-7000-8000-0000000000a2',
  camilleStudioSud: '019a6b10-0000-7000-8000-0000000000a3',
  leaStudioPivot: '019a6b10-0000-7000-8000-0000000000a4',
  lateAtelierNord: '019a6b10-0000-7000-8000-0000000000a5',
  leaStudioOuest: '019a6b10-0000-7000-8000-0000000000a6',
} as const;

/** The browser of the contract's examples. */
const client = {
  ipAddress: '86.247.12.30',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
} as const;

/** The organizations whose proof organization-service refuses: deletion pending or done. */
const refused = new Set<string>();

/** The `apiTokenGeneration` of the proof of each organization, `0` when absent. */
const generations = new Map<string, number>();

/** The tombstones the export of organization-service lists. */
const exported: DeletedOrganizationPage['items'] = [];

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
 * Publishes an event on its `evt.` subject with the `admin` user of the `nats-streams` container.
 *
 * @param name - The event name.
 * @param payload - The payload, without its id and instant.
 * @returns The id of the event.
 */
function publishEvent(name: string, payload: Record<string, unknown>): string {
  const id = randomUUID();
  compose(
    'exec',
    '-T',
    'nats-streams',
    'nats',
    'pub',
    '--jetstream',
    '--header',
    `Nats-Msg-Id:${id}`,
    `evt.${name}`,
    JSON.stringify({ id, occurredAt: new Date().toISOString(), ...payload }),
  );
  return id;
}

/** Publishes a `member.joined.v1`. */
function joined(organizationId: string, memberId: string, userId: string, role: string): void {
  publishEvent('member.joined.v1', {
    organizationId,
    actor: { type: 'user', id: userId },
    version: 1,
    memberId,
    userId,
    role,
    invitationId: null,
  });
}

/** Publishes an `organization.deletion-scheduled.v1`. */
function scheduled(organizationId: string, deletionId: string, deletionSequence: number): void {
  publishEvent('organization.deletion-scheduled.v1', {
    organizationId,
    actor: { type: 'user', id: people.camille },
    version: 2 + deletionSequence,
    deletionId,
    deletionSequence,
    deleteAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
    organization: { name: 'Atelier Nord' },
  });
}

/** Publishes an `organization.deletion-cancelled.v1`. */
function cancelled(organizationId: string, deletionId: string, deletionSequence: number): void {
  publishEvent('organization.deletion-cancelled.v1', {
    organizationId,
    actor: { type: 'user', id: people.camille },
    version: 3 + deletionSequence,
    deletionId,
    deletionSequence,
  });
}

/** Publishes an `organization.deleted.v1`. */
function deleted(organizationId: string, deletionId: string, deletionSequence: number): void {
  publishEvent('organization.deleted.v1', {
    organizationId,
    actor: { type: 'system', id: 'organization-service' },
    version: 3 + deletionSequence,
    deletionId,
    deletionSequence,
    ownerUserId: people.camille,
    organization: { name: 'Atelier Nord' },
  });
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

/** Applies the migrations with `src/migrate.ts`, as the migration container does. */
async function runMigrator(): Promise<void> {
  vi.resetModules();
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    await import('../src/migrate.js');
  } finally {
    log.mockRestore();
  }
}

describe('identity-service deletion of an organization', () => {
  /** A session of Atelier Nord idle beyond its one-hour policy, from the scheduling on. */
  let idle: { readonly id: string; readonly token: string } = { id: '', token: '' };
  const apiGateway = keyPair('test-api-gateway');
  let app: NestExpressApplication;
  let gateway: InternalTokenSigner;
  let authority: Awaited<ReturnType<typeof startOrganizationMembershipAuthority>> | undefined;

  /** The claims of the gateway acting as itself. */
  const system: InternalTokenClaims = {
    actor: { type: 'system', id: 'api-gateway' },
    organizationId: null,
  };

  /** The claims of a signed-in user, with the current organization of its session. */
  function user(userId: string, organizationId: string | null = null): InternalTokenClaims {
    return organizationId === null
      ? { actor: { type: 'user', id: userId }, organizationId: null }
      : {
          actor: { type: 'user', id: userId },
          organizationId,
          role: 'member',
          scopes: ['tasks:read', 'tasks:write', 'members:read', 'webhooks:manage'],
        };
  }

  /** Sends a request to the service with an internal token of the API gateway. */
  async function call(
    method: 'get' | 'post' | 'put',
    path: string,
    claims: InternalTokenClaims,
    body?: object,
  ): Promise<Response> {
    const pending = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await gateway.sign('identity-service', claims)}`);
    return body === undefined ? pending : pending.send(body);
  }

  /** Runs a statement in a system transaction of the application role. */
  async function systemQuery<TRow>(text: string, values: unknown[] = []): Promise<TRow[]> {
    return app
      .get(SystemTransactionRunner)
      .run(async (tx) => (await tx.client.query(text, values)).rows as TRow[]);
  }

  /** Waits until an assertion passes. */
  async function until(assertion: () => Promise<void>): Promise<void> {
    await vi.waitFor(assertion, { timeout: 30_000, interval: 200 });
  }

  /** Counts the rows of a table that name an organization. */
  async function count(table: string, organizationId: string): Promise<number> {
    const [row] = await systemQuery<{ count: string }>(
      `select count(*) from ${table} where organization_id = $1`,
      [organizationId],
    );
    return Number(row?.count ?? 0);
  }

  /** Reads the deletion state of an organization. */
  async function deletionState(
    organizationId: string,
  ): Promise<
    { status: string; deletion_sequence: number; deleted: boolean; erased: boolean } | undefined
  > {
    const [row] = await systemQuery<{
      status: string;
      deletion_sequence: number;
      deleted: boolean;
      erased: boolean;
    }>(
      `select status, deletion_sequence, deleted_at is not null as deleted,
              erased_at is not null as erased
         from organization_deletion_states where organization_id = $1`,
      [organizationId],
    );
    return row;
  }

  /** Opens a session of a user, makes it act on an organization and returns its id and token. */
  async function openIn(
    userId: string,
    organizationId: string,
  ): Promise<{ readonly id: string; readonly token: string }> {
    const opened = await app.get(OpenSession, { strict: false }).execute({
      userId,
      persistent: false,
      client,
      newDeviceNotice: null,
      authentication: 'password',
    });
    const chosen = await call(
      'put',
      `/internal/v1/sessions/${opened.id}/organization`,
      user(userId),
      {
        organizationId,
      },
    );
    expect(chosen.status).toBe(200);
    return { id: opened.id, token: opened.token };
  }

  /** Introspects a session token. */
  async function introspectSession(token: string): Promise<{ active: boolean }> {
    return (await call('post', '/internal/v1/tokens/introspect', system, { token })).body as {
      active: boolean;
    };
  }

  /** Opens a session of a user and makes it act on an organization. */
  async function sessionIn(userId: string, organizationId: string): Promise<string> {
    const opened = await app.get(OpenSession, { strict: false }).execute({
      userId,
      persistent: false,
      client,
      newDeviceNotice: null,
      authentication: 'password',
    });
    const chosen = await call(
      'put',
      `/internal/v1/sessions/${opened.id}/organization`,
      user(userId),
      {
        organizationId,
      },
    );
    expect(chosen.status).toBe(200);
    return opened.id;
  }

  /** Creates a personal API token from a session acting on the organization. */
  async function createToken(userId: string, organizationId: string): Promise<string> {
    const sessionId = await sessionIn(userId, organizationId);
    const response = await call('post', '/internal/v1/api-tokens', user(userId, organizationId), {
      name: 'Synchronisation GitLab',
      scopes: ['tasks:read'],
      sessionId,
    });
    expect(response.status).toBe(201);
    return (response.body as { secret: string }).secret;
  }

  /** Introspects a personal API token. */
  async function introspectToken(token: string): Promise<{ active: boolean }> {
    return (await call('post', '/internal/v1/api-tokens/introspect', system, { token })).body as {
      active: boolean;
    };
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
    vi.stubEnv(
      'MIGRATION_DATABASE_URL',
      `postgres://identity_migrator:identity_migrator@127.0.0.1:${postgresPort}/identity`,
    );
    await runMigrator();

    joined(organizations.atelierNord, members.camilleAtelierNord, people.camille, 'owner');
    joined(organizations.atelierNord, members.inesAtelierNord, people.ines, 'member');
    joined(organizations.studioSud, members.camilleStudioSud, people.camille, 'owner');
    joined(organizations.studioPivot, members.leaStudioPivot, people.lea, 'owner');

    vi.stubEnv('PORT', '3010');
    vi.stubEnv('LOG_PRETTY', 'false');
    vi.stubEnv('LOG_LEVEL', 'warn');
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
    vi.stubEnv('PASSWORD_PEPPER', 'integration-test-password-pepper-deletion-0000');
    vi.stubEnv('WEBAUTHN_RP_ID', 'app.cadenway.localhost');
    vi.stubEnv('WEBAUTHN_ORIGINS', 'http://app.cadenway.localhost');
    vi.stubEnv('IDENTITY_ORGANIZATION_DELETION_ENABLED', 'true');
    vi.stubEnv('IDENTITY_MEMBER_ACTIVITY_ENABLED', 'true');

    authority = await startOrganizationMembershipAuthority(
      async (organizationId, userId) => {
        if (refused.has(organizationId)) {
          return null;
        }
        const [membership] = await systemQuery<SearchMembership>(
          `select id as "memberId", role, version from memberships
            where organization_id = $1 and user_id = $2 and removed_at is null`,
          [organizationId, userId],
        );
        return membership === undefined
          ? null
          : { ...membership, apiTokenGeneration: generations.get(organizationId) ?? 0 };
      },
      undefined,
      (cursor) =>
        cursor === 'stale-cursor'
          ? 'invalid-cursor'
          : cursor === 'tail'
            ? { items: [], nextCursor: null }
            : { items: [...exported], nextCursor: 'tail' },
    );
    vi.stubEnv('ORGANIZATION_SERVICE_URL', authority.origin);
    vi.stubEnv('IDENTITY_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK', authority.privateJwk);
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
    await until(async () => {
      expect(await count('memberships', organizations.studioPivot)).toBe(1);
      expect(await count('memberships', organizations.atelierNord)).toBe(2);
      expect(await count('memberships', organizations.studioSud)).toBe(1);
    });
  });

  afterAll(async () => {
    try {
      await app.close();
    } finally {
      await authority?.close();
      vi.unstubAllEnvs();
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('refuses a personal API token created before a cancellation, and accepts one created after it', async () => {
    const before = await createToken(people.camille, organizations.studioSud);
    expect(await introspectToken(before)).toMatchObject({ active: true });

    generations.set(organizations.studioSud, 1);
    expect(await introspectToken(before)).toEqual({ active: false });

    const after = await createToken(people.camille, organizations.studioSud);
    expect(await introspectToken(after)).toMatchObject({ active: true });
    const [stored] = await systemQuery<{ generations: number[] }>(
      `select array_agg(api_token_generation order by created_at) as generations
         from api_tokens where organization_id = $1`,
      [organizations.studioSud],
    );
    expect(stored?.generations).toEqual([0, 1]);
  });

  it('orders the scheduling and the cancellation by sequence, a cancellation first included', async () => {
    const deletionId = randomUUID();
    cancelled(organizations.studioSud, deletionId, 2);
    await until(async () => {
      expect(await deletionState(organizations.studioSud)).toMatchObject({
        status: 'cancelled',
        deletion_sequence: 2,
      });
    });
    const sessionId = await sessionIn(people.camille, organizations.studioSud);

    scheduled(organizations.studioSud, deletionId, 1);

    // The late scheduling changes no state, but its housekeeping still clears the contexts.
    await until(async () => {
      const [session] = await systemQuery<{ organization_id: string | null }>(
        'select organization_id from sessions where id = $1',
        [sessionId],
      );
      expect(session?.organization_id).toBeNull();
    });
    expect(await deletionState(organizations.studioSud)).toMatchObject({
      status: 'cancelled',
      deletion_sequence: 2,
    });
  });

  it('clears the session contexts of a scheduled organization once per deletion, each with its event', async () => {
    const camille = await sessionIn(people.camille, organizations.atelierNord);
    const ines = await sessionIn(people.ines, organizations.atelierNord);
    const token = await createToken(people.ines, organizations.atelierNord);
    idle = await openIn(people.camille, organizations.atelierNord);
    await systemQuery(
      `insert into authentication_policies (organization_id, session_inactivity_timeout_minutes)
         values ($1, 60)
         on conflict (organization_id) do update set session_inactivity_timeout_minutes = 60`,
      [organizations.atelierNord],
    );
    await systemQuery(
      "update sessions set last_active_at = now() - interval '2 hours' where id = $1",
      [idle.id],
    );
    expect(await introspectSession(idle.token)).toEqual({ active: false });
    refused.add(organizations.atelierNord);
    // The proof refuses the organization: a token is refused as such, not as a session expiry.
    const refusedToken = await call(
      'post',
      '/internal/v1/api-tokens',
      user(people.ines, organizations.atelierNord),
      { name: 'Synchronisation GitLab', scopes: ['tasks:read'], sessionId: ines },
    );
    expect(refusedToken.status).toBe(404);
    expect(refusedToken.body).toMatchObject({ code: 'organization.not-found' });
    const deletionId = randomUUID();

    scheduled(organizations.atelierNord, deletionId, 1);
    scheduled(organizations.atelierNord, deletionId, 1);

    await until(async () => {
      const sessions = await systemQuery<{ organization_id: string | null; version: number }>(
        'select organization_id, version from sessions where id = any($1::uuid[]) order by id',
        [[camille, ines]],
      );
      expect(sessions.map((session) => session.organization_id)).toEqual([null, null]);
    });
    const events = await systemQuery<{ session_id: string }>(
      `select payload->>'sessionId' as session_id from outbox_events
        where event_name = $1 and payload->>'sessionId' = any($2::text[])`,
      [SESSION_ORGANIZATION_CHANGED_V1, [camille, ines]],
    );
    // One event when each session chose the organization, one when it left it.
    expect(events).toHaveLength(4);
    const [clearances] = await systemQuery<{ count: string }>(
      'select count(*) from pgboss.job where name = $1 and data->>$2 = $3',
      ['organization.session-clearance', 'organizationId', organizations.atelierNord],
    );
    expect(Number(clearances?.count)).toBe(1);
    await until(async () => {
      const [clearance] = await systemQuery<{ completed: boolean }>(
        `select completed_at is not null as completed from organization_session_clearances
          where organization_id = $1 and deletion_id = $2`,
        [organizations.atelierNord, deletionId],
      );
      expect(clearance?.completed).toBe(true);
    });
    expect(await deletionState(organizations.atelierNord)).toMatchObject({
      status: 'scheduled',
      deletion_sequence: 1,
    });
    // The proof refuses the organization: its tokens are inactive without any event.
    expect(await introspectToken(token)).toEqual({ active: false });
    // A session already ended by the inactivity of the organization is not touched.
    const [untouched] = await systemQuery<{ organization_id: string | null }>(
      'select organization_id from sessions where id = $1',
      [idle.id],
    );
    expect(untouched?.organization_id).toBe(organizations.atelierNord);
  });

  it('enqueues again a clearance still pending after its deadline, with a key of its attempt', async () => {
    await systemQuery(
      `update organization_session_clearances
          set completed_at = null, next_attempt_at = now() - interval '1 minute'
        where organization_id = $1`,
      [organizations.studioSud],
    );

    await expect(
      app.get(RecoverDeletedOrganizations, { strict: false }).execute(new AbortController().signal),
    ).resolves.toMatchObject({ clearancesResumed: 1 });

    await until(async () => {
      const [clearance] = await systemQuery<{ completed: boolean; attempts: number }>(
        `select completed_at is not null as completed, attempts
           from organization_session_clearances where organization_id = $1`,
        [organizations.studioSud],
      );
      expect(clearance).toEqual({ completed: true, attempts: 1 });
    });
    const [attempt] = await systemQuery<{ count: string }>(
      "select count(*) from pgboss.job where name = $1 and data->>'organizationId' = $2",
      ['organization.session-clearance', organizations.studioSud],
    );
    expect(Number(attempt?.count)).toBe(2);
  });

  it('erases the data of an organization deleted for good and drops every later event of it', async () => {
    const deletionId = randomUUID();
    await systemQuery(
      `insert into organization_choices (user_id, organization_id) values ($1, $2)
         on conflict (user_id) do update set organization_id = excluded.organization_id`,
      [people.ines, organizations.atelierNord],
    );
    expect(await introspectSession(idle.token)).toEqual({ active: false });

    deleted(organizations.atelierNord, deletionId, 2);
    deleted(organizations.atelierNord, deletionId, 2);

    await until(async () => {
      expect(await deletionState(organizations.atelierNord)).toMatchObject({
        status: 'deleted',
        deletion_sequence: 2,
        erased: true,
      });
    });
    for (const table of [
      'memberships',
      'api_tokens',
      'organization_choices',
      'authentication_policies',
      'realtime_tickets',
      'saml_account_links',
    ]) {
      expect(await count(table, organizations.atelierNord)).toBe(0);
    }
    expect(await count('organization_tombstones', organizations.atelierNord)).toBe(1);
    // Losing the one-hour policy does not bring the idle session back: it was closed for good.
    expect(await introspectSession(idle.token)).toEqual({ active: false });
    const [closed] = await systemQuery<{ revoked: boolean }>(
      'select revoked_at is not null as revoked from sessions where id = $1',
      [idle.id],
    );
    expect(closed?.revoked).toBe(true);

    cancelled(organizations.atelierNord, deletionId, 9);
    joined(organizations.atelierNord, members.lateAtelierNord, people.lea, 'owner');
    scheduled(organizations.atelierNord, randomUUID(), 10);
    // A later event of the organization never brings anything back.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await deletionState(organizations.atelierNord)).toMatchObject({
      status: 'deleted',
      deletion_sequence: 2,
    });
    expect(await count('memberships', organizations.atelierNord)).toBe(0);
    expect(await count('organization_session_clearances', organizations.atelierNord)).toBe(1);
  });

  it('recovers a deletion it missed from the export of organization-service, from the start after a refused cursor', async () => {
    await systemQuery(
      `insert into organization_deletion_recoveries (id, cursor) values ('deleted-organizations', 'stale-cursor')
         on conflict (id) do update set cursor = excluded.cursor`,
    );
    exported.push({
      organizationId: organizations.studioPivot,
      deletedAt: new Date().toISOString(),
      ownerUserId: people.lea,
      organization: { name: 'Studio Pivot' },
    });

    await expect(
      app.get(RecoverDeletedOrganizations, { strict: false }).execute(new AbortController().signal),
    ).resolves.toMatchObject({ read: 1, restarted: true });

    await until(async () => {
      expect(await deletionState(organizations.studioPivot)).toMatchObject({
        status: 'deleted',
        deletion_sequence: 0,
        erased: true,
      });
    });
    expect(await count('memberships', organizations.studioPivot)).toBe(0);
    expect(await count('organization_tombstones', organizations.studioPivot)).toBe(1);
  });

  it('lifts the ownership of an organization deleted for good, not of one whose deletion is pending', async () => {
    const pending = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b45';
    const deletedForGood = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b46';
    for (const [memberId, organizationId] of [
      ['019a6b10-0000-7000-8000-0000000000b1', pending],
      ['019a6b10-0000-7000-8000-0000000000b2', deletedForGood],
    ]) {
      await systemQuery(
        `insert into memberships (id, organization_id, user_id, role, version)
           values ($1, $2, $3, 'owner', 1)`,
        [memberId, organizationId, people.ines],
      );
    }
    // A tombstone whose erasure has not run: the membership row is still there.
    await systemQuery(
      'insert into organization_tombstones (organization_id, deleted_at) values ($1, now())',
      [deletedForGood],
    );

    await expect(
      app.get(FindOwnedOrganizations, { strict: false }).execute({ userId: people.ines }),
    ).resolves.toEqual({ organizationIds: [pending] });
    expect(await count('memberships', deletedForGood)).toBe(1);
  });

  it('finds with its daily full scan a tombstone that appeared behind the saved cursor without an event', async () => {
    exported.unshift({
      organizationId: organizations.studioSud,
      deletedAt: new Date().toISOString(),
      ownerUserId: people.camille,
      organization: { name: 'Studio Sud' },
    });
    const recover = app.get(RecoverDeletedOrganizations, { strict: false });

    await expect(recover.execute(new AbortController().signal)).resolves.toMatchObject({
      read: 0,
      scanned: 0,
    });
    expect(await count('organization_tombstones', organizations.studioSud)).toBe(0);

    await systemQuery(
      "update organization_deletion_recoveries set last_full_scan_at = now() - interval '25 hours'",
    );
    await expect(recover.execute(new AbortController().signal)).resolves.toMatchObject({
      scanned: 2,
    });
    await until(async () => {
      expect(await deletionState(organizations.studioSud)).toMatchObject({
        status: 'deleted',
        erased: true,
      });
    });
    expect(await count('memberships', organizations.studioSud)).toBe(0);
  });
  it('erases the window of a marked request held across the expiry of its session by the final deletion', async () => {
    joined(organizations.studioOuest, members.leaStudioOuest, people.lea, 'owner');
    await until(async () => {
      expect(await count('memberships', organizations.studioOuest)).toBe(1);
    });
    const session = await openIn(people.lea, organizations.studioOuest);
    // The session ends two seconds from now, while its marked request is still in flight: the
    // erasure, which skips an expired session, cannot rely on the lock of the session.
    await systemQuery(
      `update sessions set expires_at = now() + interval '2 seconds' where id = $1`,
      [session.id],
    );
    const pause = "hashtextextended('test:pause-member-activity-event', 0)";
    const holder = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await holder.connect();
    try {
      // The writer stops in the insert of its event, its window written, with the lock of its
      // session and the shared lock of the organization; the lock timeout of the application role
      // is lifted for that wait only.
      await holder.query(`create function pause_member_activity_event() returns trigger
        language plpgsql as $$ begin
          perform set_config('lock_timeout', '30s', true);
          perform pg_advisory_xact_lock(${pause});
          return new;
        end $$`);
      await holder.query(`create trigger pause_member_activity_event before insert on outbox_events
        for each row when (new.event_name = 'user.activity-recorded.v1')
        execute function pause_member_activity_event()`);
      await holder.query(`select pg_advisory_lock(${pause})`);
      const marked = call('post', '/internal/v1/tokens/introspect', system, {
        token: session.token,
        recordActivity: true,
      });
      const waitingAdvisoryLocks = async (): Promise<number> => {
        const [row] = await systemQuery<{ waiting: number }>(
          `select count(*)::int as waiting from pg_locks where locktype = 'advisory' and not granted`,
        );
        return row?.waiting ?? 0;
      };
      await vi.waitFor(
        async () => {
          expect(await waitingAdvisoryLocks()).toBeGreaterThanOrEqual(1);
        },
        { timeout: 5_000, interval: 50 },
      );
      await vi.waitFor(
        async () => {
          const [row] = await systemQuery<{ expired: boolean }>(
            'select expires_at <= now() as expired from sessions where id = $1',
            [session.id],
          );
          expect(row?.expired).toBe(true);
        },
        { timeout: 5_000, interval: 50 },
      );

      // The final deletion, as its consumer applies `organization.deleted.v1` in the context of
      // the organization, waits for the writer before its tombstone and its state commit.
      const deletion = runWithOrganizationContext(
        {
          organizationId: organizations.studioOuest,
          actor: { type: 'system', id: 'identity-service' },
          role: null,
          scopes: [],
        },
        () =>
          app.get(ApplyOrganizationDeleted, { strict: false }).execute({
            organizationId: organizations.studioOuest,
            deletionSequence: 1,
            deletedAt: new Date(),
          }),
      );
      deletion.catch(() => undefined);
      await vi.waitFor(
        async () => {
          expect(await waitingAdvisoryLocks()).toBeGreaterThanOrEqual(2);
        },
        { timeout: 3_000, interval: 50 },
      );
      expect((await deletionState(organizations.studioOuest))?.deleted ?? false).toBe(false);
      await holder.query(`select pg_advisory_unlock(${pause})`);
      await deletion;
      expect((await marked).status).toBe(200);
    } finally {
      // Let a writer still paused finish first: dropping the trigger waits for its insert.
      await holder.query('select pg_advisory_unlock_all()');
      await holder.query('drop trigger if exists pause_member_activity_event on outbox_events');
      await holder.query('drop function if exists pause_member_activity_event()');
      await holder.end();
    }

    await until(async () => {
      expect(await deletionState(organizations.studioOuest)).toMatchObject({
        status: 'deleted',
        erased: true,
      });
    });
    expect(await count('member_activity_windows', organizations.studioOuest)).toBe(0);
  });
});
