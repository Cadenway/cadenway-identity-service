import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import {
  CompleteOAuthSignInInternalResponse,
  CompleteSamlSignInInternalResponse,
  FinishFederatedSignInInternalResponse,
  FinishSsoReauthenticationInternalResponse,
  InspectSignInChallengeInternalResponse,
  StartFederatedSignInInternalResponse,
  StartSsoReauthenticationInternalResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import { createApplication, InternalTokenSigner, loadConfig } from '@cadenway/nest-common';
import type {
  Ed25519PrivateJwk,
  Ed25519PublicJwk,
  InternalTokenClaims,
} from '@cadenway/nest-common';
import { assertNoActiveTransaction, SystemTransactionRunner } from '@cadenway/nest-common/database';
import { JobProducer } from '@cadenway/nest-jobs/runtime';
import { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { http, HttpResponse, passthrough } from 'msw';
import { setupServer } from 'msw/node';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { appConfigSchema } from '../src/config/app-config.js';
import { configurePrivateHttpPolicies } from '../src/infrastructure/private-http-policies.js';
import type { AuthenticatorAppSecrets } from '../src/modules/accounts/application/ports/outbound/security/two-step/authenticator-app-secrets.port.js';
import type { BackupCodeSecrets } from '../src/modules/accounts/application/ports/outbound/security/two-step/backup-code-secrets.port.js';
import type { AccountsUnitOfWork } from '../src/modules/accounts/application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { isConfiguredSocialLink } from '../src/modules/accounts/application/services/federated-sign-in/configured-provider.service.js';
import { UNIT_OF_WORK } from '../src/modules/accounts/composition/tokens/accounts/accounts-unit-of-work.token.js';
import { AUTHENTICATOR_APP_SECRETS } from '../src/modules/accounts/composition/tokens/two-step/authenticator-app-secrets.token.js';
import { BACKUP_CODE_SECRETS } from '../src/modules/accounts/composition/tokens/two-step/backup-code-secrets.token.js';
import { User } from '../src/modules/accounts/domain/aggregates/account/user.aggregate.js';
import { FederatedSignInFlow } from '../src/modules/accounts/domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { TwoStepVerification } from '../src/modules/accounts/domain/aggregates/two-step/two-step-verification.aggregate.js';
import { EmailAddress } from '../src/modules/accounts/domain/value-objects/email/email-address.value-object.js';
import { digestFederatedCredential } from '../src/modules/accounts/infrastructure/adapters/federated-sign-in/versioned-social-flow-credentials.adapter.js';
import { DrizzleFederatedAccountLinkRepository } from '../src/modules/accounts/infrastructure/persistence/drizzle/repositories/federated-sign-in/drizzle-federated-account-link.repository.js';
import { DrizzleFederatedSignInFlowRepository } from '../src/modules/accounts/infrastructure/persistence/drizzle/repositories/federated-sign-in/drizzle-federated-sign-in-flow.repository.js';
import { SystemAccountsUnitOfWork } from '../src/modules/accounts/infrastructure/persistence/drizzle/transactions/accounts/system-accounts.unit-of-work.js';
import { SystemFederatedFinishUnitOfWork } from '../src/modules/accounts/infrastructure/persistence/drizzle/transactions/federated-sign-in/system-federated-finish.unit-of-work.js';
import { OpenSession } from '../src/modules/sessions/public/session/open-session.js';
import {
  callbackUrl,
  connection as samlFixtureConnection,
  createTestIdp,
  serviceProvider,
  signedPost,
  subject as samlSubject,
} from './support/federated-saml.fixture.js';
import { freePort } from './support/loopback-port.fixture.js';
import { startOrganizationMembershipAuthority } from './support/organization-membership.fixture.js';

// The seven authentication flows, the introspection, the revocation and the reading of a user,
// through HTTP as the API gateway calls them, on the service as main.ts assembles it, against a
// disposable PostgreSQL and NATS started from compose.dev.yaml (see service-wiring.int-spec.ts for
// why Compose rather than containers of @cadenway/nest-testing). Time-dependent rules (the 30 s
// throttle, the expiry of a code, the inactivity of a session) are reached by moving the stored
// instants back, never by waiting: as the migrator role for the tables of the accounts module, in a
// system transaction of the application role for `sessions`, whose policy is forced since its rows
// carry the current organization of the session (migration 0003). A code is read from its message in
// EVENTS_RESTRICTED, as notification-service receives it: once the relay publishes it, the outbox row
// keeps a redacted envelope only (@cadenway/nest-messaging 0.1.2).

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the wiring test and from any developer stack. */
const project = `cadenway-identity-service-auth-test-${String(process.pid)}`;
let natsHostPort = '0';

/** A pepper for the run only. */
const pepper = 'integration-test-password-pepper-auth-flows-0000';

/** The password of the mockup's examples, 22 characters. */
const password = 'atelier-nord-sprint-14';

/** The password of a later sign-up of the same address by someone else than its owner. */
const otherPassword = 'not-camille-sprint-15';

/** Camille Martin (CM), of Atelier Nord, the person the mockup signs up and in. */
const camille = { name: 'Camille Martin', email: 'camille.martin@ateliernord.fr' } as const;

/** The browser of the contract's examples. */
const client = {
  ipAddress: '86.247.12.30',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
} as const;

/** Every secret the run handled: passwords, codes and tokens, none of which may reach a log line. */
const secrets: string[] = [password, otherPassword, pepper];

/** Every log line the application wrote. */
const logLines: string[] = [];

const federationBase = '/internal/v1/auth/sign-in/federated';
const oidcConnection = { provider: 'google', issuer: 'https://accounts.google.com' } as const;
const oidcClientId = 'atelier-nord-fixture-client';
const gatewayOrigin = 'https://api.example.test';
const oidcCallback = `${gatewayOrigin}/v1/auth/sign-in/federated/providers/google/callback`;
const samlConnection = { ...samlFixtureConnection, organizationId: randomUUID() };
const samlEntryPoint = 'https://idp.example.test/atelier-nord/sso';

/** Matches any string, typed for an object literal. */
const anyString: unknown = expect.any(String);

/**
 * Matches a string against a pattern, typed for an object literal.
 *
 * @param pattern - The pattern.
 * @returns The asymmetric matcher.
 */
function matching(pattern: RegExp): unknown {
  return expect.stringMatching(pattern);
}

/**
 * Matches an object that has at least these members, typed for an object literal.
 *
 * @param shape - The members.
 * @returns The asymmetric matcher.
 */
function containing(shape: object): unknown {
  return expect.objectContaining(shape);
}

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
      env: { ...process.env, DEV_POSTGRES_PORT: '0', DEV_NATS_PORT: natsHostPort },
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

/** The payload of a `one-time-code.issued.v1` message, as notification-service receives it. */
interface IssuedCodeMessage {
  readonly codeId: string;
  readonly purpose: string;
  readonly code: string;
  readonly language: string;
  readonly [member: string]: unknown;
}

/**
 * Reads the payloads of every message on `restricted.one-time-code.issued.v1` in
 * `EVENTS_RESTRICTED`, oldest first, with the `admin` user of the `nats-streams` container and an
 * ephemeral consumer that stops at the end of the stream, or after 2 seconds when it is empty.
 *
 * @returns The payloads.
 */
function issuedCodeMessages(): IssuedCodeMessage[] {
  const output = compose(
    'exec',
    '-T',
    'nats-streams',
    'nats',
    'subscribe',
    'restricted.one-time-code.issued.v1',
    '--stream',
    'EVENTS_RESTRICTED',
    '--all',
    '--terminate-at-end',
    '--wait',
    '2s',
    '--raw',
  );
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as IssuedCodeMessage);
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

describe('identity-service authentication flows', () => {
  const apiGateway = keyPair('test-api-gateway');
  const realtimeGateway = keyPair('test-realtime-gateway');
  const oidcKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const oidcServer = setupServer(
    http.all(/^http:\/\/127\.0\.0\.1:\d+\/internal\/v1\//u, () => passthrough()),
  );
  const samlIdp = createTestIdp();
  let app: NestExpressApplication;
  let gateway: InternalTokenSigner;
  let realtime: InternalTokenSigner;
  let migrator: pg.Pool;
  let membershipAuthority:
    Awaited<ReturnType<typeof startOrganizationMembershipAuthority>> | undefined;
  const liveMemberships = new Map<string, { memberId: string; role: 'member'; version: number }>();
  let camilleId = '';
  let camilleToken = '';
  let camilleSessionId = '';

  /**
   * Signs an internal token of the API gateway for identity-service.
   *
   * @param claims - The actor and organization of the call.
   * @param signer - The issuer, the API gateway by default.
   * @returns The bearer token.
   */
  async function bearer(
    claims: InternalTokenClaims,
    signer: InternalTokenSigner = gateway,
  ): Promise<string> {
    return `Bearer ${await signer.sign('identity-service', claims)}`;
  }

  /** The claims of the flows that run before a session exists. */
  const anonymous: InternalTokenClaims = {
    actor: { type: 'anonymous', id: null },
    organizationId: null,
  };

  /** The claims of the introspection: the gateway acting as itself. */
  const system: InternalTokenClaims = {
    actor: { type: 'system', id: 'api-gateway' },
    organizationId: null,
  };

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
   * Posts a JSON body to a route of the service.
   *
   * @param path - Path of the route.
   * @param body - Body of the request.
   * @param claims - Claims of the internal token.
   * @returns The response.
   */
  async function post(
    path: string,
    body: object,
    claims: InternalTokenClaims = anonymous,
  ): Promise<Response> {
    return request(app.getHttpServer())
      .post(path)
      .set('Authorization', await bearer(claims))
      .send(body);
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

  /** Seeds a verified local account and its existing binding to the synthetic provider. */
  async function linkedAccount(
    identity: Parameters<DrizzleFederatedAccountLinkRepository['insert']>[1],
  ): Promise<string> {
    const runner = app.get<SystemTransactionRunner>(SystemTransactionRunner);
    const accounts = app.get<AccountsUnitOfWork>(UNIT_OF_WORK);
    const account = await accounts.run((store) =>
      store.users.insert(
        User.register(
          EmailAddress.of(`linked-${randomUUID()}@example.test`),
          'Camille Martin',
          new Date(),
        ),
      ),
    );
    await runner.run(async (scope) => {
      await scope.client.query('update users set email_verified_at = now() where id = $1', [
        account.id,
      ]);
      const link = await new DrizzleFederatedAccountLinkRepository(scope).insert(
        account.id,
        identity,
      );
      if (link === null) throw new Error('The local federated account was not linked.');
    });
    return account.id;
  }

  /** Enrolls a fixture account with both an authenticator app and a usable backup code. */
  async function enrollFederatedAccount(accountId: string): Promise<string> {
    const accounts = app.get<AccountsUnitOfWork>(UNIT_OF_WORK);
    const appSecrets = app.get<AuthenticatorAppSecrets>(AUTHENTICATOR_APP_SECRETS);
    const backupSecrets = app.get<BackupCodeSecrets>(BACKUP_CODE_SECRETS);
    const [code] = backupSecrets.generate();
    if (code === undefined) throw new Error('Expected a backup code for the fixture.');
    const codeHash = backupSecrets.hashOf(accountId, code);
    if (codeHash === null) throw new Error('Expected a valid backup code for the fixture.');
    const secret = appSecrets.generate();
    secrets.push(secret, code);
    await accounts.run(async (store) => {
      await store.twoStep.insert(
        TwoStepVerification.enable(
          accountId,
          appSecrets.seal(accountId, secret),
          Math.floor(Date.now() / 30_000),
          randomBytes(32).toString('base64url'),
          new Date(),
        ),
      );
      await store.backupCodes.replaceAll(accountId, [codeHash]);
    });
    return code;
  }

  /** Starts a browser-bound flow and decodes its contracted internal response. */
  async function startFederated(body: object) {
    const response = await post(`${federationBase}/start`, body);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const started = StartFederatedSignInInternalResponse.parse(response.body as unknown);
    secrets.push(started.browserBinding);
    return { ...started, redirect: new URL(started.authorizationUrl) };
  }

  /** Counts durable sessions of the fixture account in the isolated database. */
  async function federatedSessionCount(accountId: string): Promise<number | undefined> {
    const [result] = await systemQuery<{ count: number }>(
      'select count(*)::int as count from sessions where user_id = $1',
      [accountId],
    );
    return result?.count;
  }

  /** Asserts that a linked provider reached the ordinary Identity session endpoint. */
  async function finishFederated(receipt: string, accountId: string, persistent: boolean) {
    expect(await federatedSessionCount(accountId)).toBe(0);
    secrets.push(receipt);
    const finished = issued(await post(`${federationBase}/finish`, { receipt, client }));
    expect(finished.status).toBe(200);
    expect(finished.headers['cache-control']).toBe('private, no-store');
    const session = FinishFederatedSignInInternalResponse.parse(finished.body as unknown);
    expect(session.user.id).toBe(accountId);
    expect(session.session.persistent).toBe(persistent);
    const replay = await post(`${federationBase}/finish`, { receipt, client });
    expect(replay.status).toBe(422);
    expect(replay.body).toMatchObject({ code: 'auth.federated-sign-in-refused' });
    expect(await federatedSessionCount(accountId)).toBe(1);
    return session;
  }

  /**
   * Wakes the relay until every `one-time-code.issued.v1` of the outbox is published.
   */
  async function publishCodes(): Promise<void> {
    await vi.waitFor(
      async () => {
        app.get(OutboxRelay).wake();
        const pending = await systemQuery<{ count: number }>(
          `select count(*)::int as count from outbox_events
            where event_name = 'one-time-code.issued.v1' and status <> 'sent'`,
        );
        expect(pending).toEqual([{ count: 0 }]);
      },
      { timeout: 15_000, interval: 100 },
    );
  }

  /**
   * Reads the message of the latest code issued to an address for a purpose, as
   * notification-service receives it: the latest row of `one_time_codes` names the code, and its
   * message is read from `EVENTS_RESTRICTED` once the relay published it. The outbox row cannot
   * serve: the relay replaces its payload with a redacted envelope in the statement that marks it
   * sent.
   *
   * @param email - Recipient address.
   * @param purpose - Purpose of the code.
   * @returns The payload of the message.
   */
  async function issuedCode(email: string, purpose: string): Promise<IssuedCodeMessage> {
    const rows = await migrator.query<{ id: string }>(
      `select one_time_codes.id from one_time_codes join users on users.id = one_time_codes.user_id
        where users.email = $1 and one_time_codes.purpose = $2
        order by one_time_codes.created_at desc, one_time_codes.id desc limit 1`,
      [email, purpose],
    );
    const codeId = rows.rows[0]?.id;
    if (codeId === undefined) {
      throw new Error(`No code was issued to ${email} for ${purpose}.`);
    }
    await publishCodes();
    const message = issuedCodeMessages().find((payload) => payload.codeId === codeId);
    if (message === undefined) {
      throw new Error(`The code issued to ${email} for ${purpose} is not in EVENTS_RESTRICTED.`);
    }
    secrets.push(message.code);
    return message;
  }

  /**
   * Reads the latest code emailed to an address for a purpose (see `issuedCode`).
   *
   * @param email - Recipient address.
   * @param purpose - Purpose of the code.
   * @returns The 6 digits.
   */
  async function latestCode(email: string, purpose: string): Promise<string> {
    return (await issuedCode(email, purpose)).code;
  }

  /**
   * Counts the outbox rows of an event.
   *
   * @param name - Event name.
   * @returns The number of rows.
   */
  async function eventCount(name: string): Promise<number> {
    const rows = await systemQuery<{ count: number }>(
      'select count(*)::int as count from outbox_events where event_name = $1',
      [name],
    );
    return rows[0]?.count ?? 0;
  }

  /**
   * Moves the last code request of an address back by 31 seconds, past the 30-second throttle; the
   * hourly count of the address is kept.
   *
   * @param email - The address.
   */
  async function passThrottle(email: string): Promise<void> {
    await migrator.query(
      `update code_requests set last_requested_at = last_requested_at - interval '31 seconds'
        where email = $1`,
      [email],
    );
  }

  /**
   * A code different from `code`, of 6 digits.
   *
   * @param code - A code.
   * @returns Another code.
   */
  function wrong(code: string): string {
    return code === '000000' ? '111111' : '000000';
  }

  /**
   * Remembers the token of a session for the log check, and returns the response.
   *
   * @param response - A response that issued a session.
   * @returns The same response.
   */
  function issued(response: Response): Response {
    const token = (response.body as { token?: unknown }).token;
    if (typeof token === 'string') {
      secrets.push(token);
    }
    return response;
  }

  beforeAll(async () => {
    natsHostPort = await freePort();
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
    const migratorUrl = `postgres://identity_migrator:identity_migrator@127.0.0.1:${postgresPort}/identity`;

    vi.stubEnv('MIGRATION_DATABASE_URL', migratorUrl);
    await runMigrator();
    migrator = new pg.Pool({ connectionString: migratorUrl, max: 1 });

    vi.stubEnv('PORT', '3010');
    vi.stubEnv('LOG_PRETTY', 'false');
    vi.stubEnv('LOG_LEVEL', 'debug');
    vi.stubEnv(
      'DATABASE_URL',
      `postgres://identity_app:identity_app@127.0.0.1:${postgresPort}/identity`,
    );
    vi.stubEnv('NATS_URL', `nats://127.0.0.1:${natsHostPort}`);
    vi.stubEnv('NATS_USER', 'identity');
    vi.stubEnv('NATS_PASSWORD', 'identity');
    vi.stubEnv('INTERNAL_TOKEN_AUDIENCE', 'identity-service');
    vi.stubEnv(
      'INTERNAL_TOKEN_TRUSTED_ISSUERS',
      JSON.stringify({
        'api-gateway': [apiGateway.publicJwk],
        'realtime-gateway': [realtimeGateway.publicJwk],
      }),
    );
    vi.stubEnv('PASSWORD_PEPPER', pepper);
    vi.stubEnv('WEBAUTHN_RP_ID', 'app.cadenway.localhost');
    vi.stubEnv('WEBAUTHN_ORIGINS', 'http://app.cadenway.localhost');
    vi.stubEnv('IDENTITY_SSO_REAUTHENTICATION_ENABLED', 'true');
    const oidcClientSecret = randomBytes(32).toString('base64url');
    const stateKey = randomBytes(32).toString('base64url');
    secrets.push(oidcClientSecret, stateKey);
    vi.stubEnv(
      'SOCIAL_SIGN_IN_CONFIG',
      JSON.stringify({
        gatewayOrigin,
        activeKeyVersion: 'k1',
        stateKeys: { k1: stateKey },
        providers: { google: { clientId: oidcClientId, clientSecret: oidcClientSecret } },
      }),
    );
    vi.stubEnv(
      'SAML_SIGN_IN_CONNECTIONS',
      JSON.stringify([
        {
          organizationId: samlConnection.organizationId,
          connectionId: samlConnection.connectionId,
          issuer: samlConnection.issuer,
          verifiedDomains: ['atelier.example.test'],
          entryPoint: samlEntryPoint,
          idpCertificate: samlIdp.certificate,
          serviceProviderEntityId: serviceProvider,
          assertionConsumerUrl: callbackUrl,
        },
      ]),
    );

    const authority = await startOrganizationMembershipAuthority((organizationId, userId) =>
      Promise.resolve(liveMemberships.get(`${organizationId}/${userId}`) ?? null),
    );
    membershipAuthority = authority;
    vi.stubEnv('ORGANIZATION_SERVICE_URL', membershipAuthority.origin);
    vi.stubEnv('IDENTITY_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK', membershipAuthority.privateJwk);
    const config = loadConfig(appConfigSchema);
    // The provider captures fetch as it is built. Delegate to MSW only during the OIDC case.
    const nativeFetch = globalThis.fetch;
    const fetchForFixture: typeof fetch = (...input) => {
      if (input[0] === `${authority.origin}/internal/v1/search-membership`) {
        return nativeFetch(...input);
      }
      const activeFetch = globalThis.fetch;
      if (activeFetch === nativeFetch || activeFetch === fetchForFixture) {
        return Promise.reject(new Error('Provider access requires the active local mock.'));
      }
      return activeFetch(...input);
    };
    vi.stubGlobal('fetch', fetchForFixture);
    try {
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
        logDestination: {
          write: (line: string): void => {
            logLines.push(line);
          },
        },
      });
    } finally {
      vi.unstubAllGlobals();
    }
    configurePrivateHttpPolicies(app);
    await app.init();
    gateway = await InternalTokenSigner.create({
      issuer: 'api-gateway',
      privateJwk: apiGateway.privateJwk,
    });
    realtime = await InternalTokenSigner.create({
      issuer: 'realtime-gateway',
      privateJwk: realtimeGateway.privateJwk,
    });
  });

  afterAll(async () => {
    try {
      await app.close();
      await migrator.end();
    } finally {
      await membershipAuthority?.close();
      vi.unstubAllEnvs();
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  describe('federated sign-in HTTP flows', () => {
    it('refuses a missing token, another service and a non-anonymous actor', async () => {
      const path = `${federationBase}/start`;
      const body = { provider: 'google' };
      const missing = await request(app.getHttpServer()).post(path).send(body);
      expect(missing.status).toBe(401);
      expect(missing.body).toMatchObject({ code: 'auth.token-missing' });
      const wrongActor = await post(path, body, system);
      expect(wrongActor.status).toBe(403);
      expect(wrongActor.body).toMatchObject({ code: 'auth.actor-not-allowed' });
      const wrongService = await request(app.getHttpServer())
        .post(path)
        .set('Authorization', await bearer(anonymous, realtime))
        .send(body);
      expect(wrongService.status).toBe(403);
      expect(wrongService.body).toMatchObject({ code: 'auth.issuer-not-allowed' });
    });

    it('checks OIDC state, PKCE, signature and link before issuing a one-use session', async () => {
      const subject = 'atelier-nord-fixture-google-id';
      const accountId = await linkedAccount({ ...oidcConnection, subject });
      const { browserBinding, redirect } = await startFederated({
        provider: 'google',
        rememberMe: true,
      });
      expect(redirect.origin).toBe(oidcConnection.issuer);
      expect(redirect.searchParams.get('redirect_uri')).toBe(oidcCallback);
      expect(redirect.searchParams.get('code_challenge_method')).toBe('S256');
      const state = redirect.searchParams.get('state');
      const nonce = redirect.searchParams.get('nonce');
      const challenge = redirect.searchParams.get('code_challenge');
      if (state === null || nonce === null || challenge === null) {
        throw new Error('Expected bound OIDC authorization parameters.');
      }
      const code = randomBytes(32).toString('base64url');
      const providerToken = randomBytes(32).toString('base64url');
      const callback = {
        provider: 'google',
        state,
        browserBinding,
        response: { outcome: 'authorized', code },
      };
      secrets.push(state, nonce, code, providerToken);
      const claims = {
        iss: oidcConnection.issuer,
        sub: subject,
        aud: oidcClientId,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60,
        nonce,
      };
      const kid = 'oidc-fixture';
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const unsigned = `${encode({ alg: 'RS256', kid })}.${encode(claims)}`;
      const signed = sign('RSA-SHA256', Buffer.from(unsigned), oidcKeys.privateKey).toString(
        'base64url',
      );
      const idToken = `${unsigned}.${signed}`;
      secrets.push(idToken);
      const exchange = vi.fn(async ({ request }: { request: globalThis.Request }) => {
        const fields = new URLSearchParams(await request.text());
        const verifier = fields.get('code_verifier');
        if (verifier === null) throw new Error('Expected a PKCE verifier.');
        expect(fields.get('code')).toBe(code);
        expect(fields.get('redirect_uri')).toBe(oidcCallback);
        expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);
        return HttpResponse.json({
          token_type: 'Bearer',
          access_token: providerToken,
          id_token: idToken,
        });
      });
      oidcServer.use(
        http.post('https://oauth2.googleapis.com/token', exchange),
        http.get('https://www.googleapis.com/oauth2/v3/certs', () =>
          HttpResponse.json({
            keys: [{ ...oidcKeys.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256' }],
          }),
        ),
      );
      oidcServer.listen({ onUnhandledFrame: 'error' });
      try {
        const foreign = await post(`${federationBase}/oauth/callback`, {
          ...callback,
          browserBinding: randomBytes(32).toString('base64url'),
        });
        expect(foreign.status).toBe(422);
        expect(exchange).not.toHaveBeenCalled();
        const completed = await post(`${federationBase}/oauth/callback`, callback);
        expect(completed.status).toBe(200);
        const { receipt } = CompleteOAuthSignInInternalResponse.parse(completed.body as unknown);
        expect((await post(`${federationBase}/oauth/callback`, callback)).status).toBe(422);
        expect(exchange).toHaveBeenCalledOnce();
        await finishFederated(receipt, accountId, true);
      } finally {
        oidcServer.close();
      }
    });

    it('rechecks SAML membership at redemption and MFA and fences a session in another organization', async () => {
      const accountId = await linkedAccount({ ...samlConnection, subject: samlSubject });
      const memberId = randomUUID();
      const otherOrganization = randomUUID();
      const otherMemberId = randomUUID();
      const sourceKey = `${samlConnection.organizationId}/${accountId}`;
      liveMemberships.set(sourceKey, { memberId, role: 'member', version: 1 });
      liveMemberships.set(`${otherOrganization}/${accountId}`, {
        memberId: otherMemberId,
        role: 'member',
        version: 1,
      });
      await systemQuery(
        `insert into memberships (id, organization_id, user_id, role, version)
         values ($1, $2, $3, 'member', 1), ($4, $5, $3, 'member', 1)`,
        [memberId, samlConnection.organizationId, accountId, otherMemberId, otherOrganization],
      );
      await systemQuery(
        'insert into organization_choices (user_id, organization_id) values ($1, $2)',
        [accountId, otherOrganization],
      );

      const proveSaml = async () => {
        const { browserBinding, redirect } = await startFederated({
          provider: 'saml',
          email: 'camille@atelier.example.test',
        });
        expect(`${redirect.origin}${redirect.pathname}`).toBe(samlEntryPoint);
        const relayState = redirect.searchParams.get('RelayState');
        const samlRequest = redirect.searchParams.get('SAMLRequest');
        if (relayState === null || samlRequest === null) throw new Error('Expected SAML state.');
        const xml = inflateRawSync(Buffer.from(samlRequest, 'base64')).toString('utf8');
        const requestId = /\bID="([^"]+)"/u.exec(xml)?.[1];
        if (requestId === undefined) throw new Error('Expected a SAML AuthnRequest ID.');
        const samlResponse = signedPost(samlIdp, {
          request: requestId,
          assertion: `_${randomUUID()}`,
        });
        secrets.push(relayState, samlResponse);
        const callback = { browserBinding, relayState, samlResponse };
        const foreign = await post(`${federationBase}/saml/callback`, {
          ...callback,
          browserBinding: randomBytes(32).toString('base64url'),
        });
        expect(foreign.status).toBe(422);
        const completed = await post(`${federationBase}/saml/callback`, callback);
        expect(completed.status).toBe(200);
        expect((await post(`${federationBase}/saml/callback`, callback)).status).toBe(422);
        return CompleteSamlSignInInternalResponse.parse(completed.body as unknown).receipt;
      };

      const session = await finishFederated(await proveSaml(), accountId, false);
      const before = await post('/internal/v1/tokens/introspect', { token: session.token }, system);
      expect(before.body).toMatchObject({ active: true, organizationId: otherOrganization });
      const revokedReceipt = await proveSaml();
      const backupCode = await enrollFederatedAccount(accountId);
      const challengeReceipt = await proveSaml();
      secrets.push(revokedReceipt, challengeReceipt);
      const challenged = await post(`${federationBase}/finish`, {
        receipt: challengeReceipt,
        client,
      });
      expect(challenged.status).toBe(202);
      const challenge = InspectSignInChallengeInternalResponse.parse(challenged.body as unknown);
      secrets.push(challenge.token);
      liveMemberships.delete(sourceKey);
      expect(
        await systemQuery('select removed_at from memberships where id = $1', [memberId]),
      ).toEqual([{ removed_at: null }]);
      const ended = await post('/internal/v1/tokens/introspect', { token: session.token }, system);
      expect(ended.body).toEqual({ active: false });
      const refusal = await post(`${federationBase}/finish`, { receipt: revokedReceipt, client });
      expect(refusal.status).toBe(422);
      expect(refusal.body).toMatchObject({ code: 'auth.federated-sign-in-refused' });
      const mfa = await post('/internal/v1/auth/sign-in/challenge/backup-code', {
        token: challenge.token,
        code: backupCode,
        client,
      });
      expect(mfa.status).toBe(422);
      expect(mfa.body).toMatchObject({ code: 'auth.challenge-expired' });
      expect(
        await systemQuery('select used_at from backup_codes where user_id = $1', [accountId]),
      ).toEqual([{ used_at: null }]);
      expect(await federatedSessionCount(accountId)).toBe(1);
    });

    it('re-authenticates a session of the company SSO at its identity provider, once, for the bound link only', async () => {
      const employee = `Employee.${randomUUID()}`;
      const accountId = await linkedAccount({ ...samlConnection, subject: employee });
      const memberId = randomUUID();
      liveMemberships.set(`${samlConnection.organizationId}/${accountId}`, {
        memberId,
        role: 'member',
        version: 1,
      });
      await systemQuery(
        `insert into memberships (id, organization_id, user_id, role, version)
         values ($1, $2, $3, 'member', 1)`,
        [memberId, samlConnection.organizationId, accountId],
      );
      /** Answers the AuthnRequest of a redirect, as the identity provider would. */
      const answer = (redirect: URL, browserBinding: string, authnInstant: Date) => {
        const relayState = redirect.searchParams.get('RelayState');
        const samlRequest = redirect.searchParams.get('SAMLRequest');
        if (relayState === null || samlRequest === null) throw new Error('Expected SAML state.');
        const xml = inflateRawSync(Buffer.from(samlRequest, 'base64')).toString('utf8');
        const requestId = /\bID="([^"]+)"/u.exec(xml)?.[1];
        if (requestId === undefined) throw new Error('Expected a SAML AuthnRequest ID.');
        const samlResponse = signedPost(samlIdp, {
          request: requestId,
          assertion: `_${randomUUID()}`,
          subject: employee,
          authnInstant: authnInstant.toISOString(),
        });
        secrets.push(relayState, samlResponse);
        return { xml, callback: { browserBinding, relayState, samlResponse } };
      };
      const signIn = await startFederated({
        provider: 'saml',
        email: 'camille@atelier.example.test',
      });
      const signedIn = answer(signIn.redirect, signIn.browserBinding, new Date());
      expect(signedIn.xml).not.toContain('ForceAuthn');
      const completed = await post(`${federationBase}/saml/callback`, signedIn.callback);
      expect(completed.status).toBe(200);
      expect(completed.body).not.toHaveProperty('purpose');
      const session = await finishFederated(
        CompleteSamlSignInInternalResponse.parse(completed.body as unknown).receipt,
        accountId,
        false,
      );
      const [used] = await systemQuery<{ id: string; last_used_at: Date | null }>(
        'select id, last_used_at from saml_account_links where user_id = $1',
        [accountId],
      );
      expect(used?.last_used_at).toBeInstanceOf(Date);
      // The session names the link it was opened through, which the start targets first.
      expect(
        await systemQuery('select saml_link_id from sessions where id = $1', [session.session.id]),
      ).toEqual([{ saml_link_id: used?.id }]);
      const base = `/internal/v1/sessions/${session.session.id}/reauthentication/sso`;

      /** Starts a re-authentication and returns the callback its identity provider answers. */
      const reauthenticate = async (authnInstant?: Date) => {
        const started = await post(base, {}, user(accountId));
        expect(started.status).toBe(200);
        expect(started.headers['cache-control']).toBe('private, no-store');
        const flow = StartSsoReauthenticationInternalResponse.parse(started.body as unknown);
        secrets.push(flow.browserBinding);
        const answered = answer(
          new URL(flow.authorizationUrl),
          flow.browserBinding,
          authnInstant ?? new Date(),
        );
        expect(answered.xml).toContain('ForceAuthn="true"');
        // The flow is issued at the very IssueInstant of its request and binds the member.
        const issueInstant = /\bIssueInstant="([^"]+)"/u.exec(answered.xml)?.[1] ?? '';
        const [stored] = await systemQuery<{ issued: string; member: string | null }>(
          `select state ->> 'issuedAtMs' as issued,
                  state -> 'reauthentication' ->> 'memberId' as member
             from federated_sign_in_flows
            where jsonb_exists(state, 'reauthentication')
              and state -> 'reauthentication' ->> 'sessionId' = $1`,
          [session.session.id],
        );
        expect(Number(stored?.issued)).toBe(Date.parse(issueInstant));
        expect(stored?.member?.length).toBeGreaterThan(0);
        const callback = await post(`${federationBase}/saml/callback`, answered.callback);
        expect(callback.status).toBe(200);
        const receipt = CompleteSamlSignInInternalResponse.parse(callback.body as unknown);
        expect(receipt.purpose).toBe('reauthentication');
        secrets.push(receipt.receipt);
        return receipt.receipt;
      };

      const stale = await reauthenticate(new Date(Date.now() - 10 * 60_000));
      const refused = await post(`${base}/finish`, { receipt: stale }, user(accountId));
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'auth.sso-reauthentication-failed' });

      const receipt = await reauthenticate();
      const atSignIn = await post(`${federationBase}/finish`, { receipt, client });
      expect(atSignIn.status).toBe(422);
      expect(atSignIn.body).toMatchObject({ code: 'auth.federated-sign-in-refused' });
      const finished = await post(`${base}/finish`, { receipt }, user(accountId));
      expect(finished.status).toBe(200);
      expect(finished.headers['cache-control']).toBe('private, no-store');
      FinishSsoReauthenticationInternalResponse.parse(finished.body as unknown);
      const replay = await post(`${base}/finish`, { receipt }, user(accountId));
      expect(replay.status).toBe(422);
      expect(replay.body).toMatchObject({ code: 'auth.sso-reauthentication-expired' });
      expect(await federatedSessionCount(accountId)).toBe(1);

      // organization-service no longer has the member while the local copy still does, so the
      // account still confirms with SSO: the start refuses with 422 and creates no flow.
      const membershipKey = `${samlConnection.organizationId}/${accountId}`;
      const liveMember = liveMemberships.get(membershipKey);
      const sessionFlows = () =>
        systemQuery<{ id: string }>(
          `select id from federated_sign_in_flows
            where jsonb_exists(state, 'reauthentication')
              and state -> 'reauthentication' ->> 'sessionId' = $1
            order by id`,
          [session.session.id],
        );
      const flowsBefore = await sessionFlows();
      liveMemberships.delete(membershipKey);
      const lagging = await post(base, {}, user(accountId));
      expect(lagging.status).toBe(422);
      expect(lagging.body).toMatchObject({ code: 'auth.sso-reauthentication-failed' });
      expect(await sessionFlows()).toEqual(flowsBefore);
      if (liveMember !== undefined) liveMemberships.set(membershipKey, liveMember);

      // A start the browser gave up on but that arrives after a newer one replaces nothing.
      const sequences = () =>
        systemQuery<{ id: string; sequence: string | null }>(
          `select id, reauthentication_attempt_sequence::text as sequence
             from federated_sign_in_flows
            where jsonb_exists(state, 'reauthentication')
              and state -> 'reauthentication' ->> 'sessionId' = $1`,
          [session.session.id],
        );
      const newer = await post(base, { attemptSequence: 1_796_900_002_000 }, user(accountId));
      expect(newer.status).toBe(200);
      secrets.push(
        StartSsoReauthenticationInternalResponse.parse(newer.body as unknown).browserBinding,
      );
      const kept = await sequences();
      expect(kept).toEqual([{ id: expect.any(String) as string, sequence: '1796900002000' }]);
      const late = await post(base, { attemptSequence: 1_796_900_001_000 }, user(accountId));
      expect(late.status).toBe(409);
      expect(late.body).toMatchObject({ code: 'auth.sso-reauthentication-superseded' });
      expect(await sequences()).toEqual(kept);
      // The newer flow has reached its expiry, and a SAML callback that holds it extends it while
      // the late start runs: the start waits for the flow, reads the extended expiry and is still
      // refused, instead of replacing the flow the callback has just renewed.
      const newerId = kept[0]?.id;
      await migrator.query(
        `update federated_sign_in_flows set expires_at = now() - interval '1 second' where id = $1`,
        [newerId],
      );
      const callback = await migrator.connect();
      let delayedStart: Promise<Response> | undefined;
      try {
        await callback.query('begin');
        await callback.query('select 1 from federated_sign_in_flows where id = $1 for update', [
          newerId,
        ]);
        delayedStart = post(base, { attemptSequence: 1_796_900_001_000 }, user(accountId));
        await vi.waitFor(
          async () => {
            const [row] = await systemQuery<{ waiting: number }>(
              'select count(*)::int as waiting from pg_locks where not granted',
            );
            expect(row?.waiting).toBeGreaterThanOrEqual(1);
          },
          { timeout: 10_000, interval: 25 },
        );
        await callback.query(
          `update federated_sign_in_flows set expires_at = now() + interval '5 minutes' where id = $1`,
          [newerId],
        );
        await callback.query('commit');
      } finally {
        await callback.query('rollback').catch(() => undefined);
        callback.release();
      }
      const extended = await delayedStart;
      expect(extended.status).toBe(409);
      expect(extended.body).toMatchObject({ code: 'auth.sso-reauthentication-superseded' });
      expect(await sequences()).toEqual(kept);
      // A gateway that sends no body starts without order and replaces the newer flow, as before.
      const unordered = await request(app.getHttpServer())
        .post(base)
        .set('Authorization', await bearer(user(accountId)));
      expect(unordered.status).toBe(200);
      secrets.push(
        StartSsoReauthenticationInternalResponse.parse(unordered.body as unknown).browserBinding,
      );
      expect(await sequences()).toEqual([{ id: expect.any(String) as string, sequence: null }]);
      const malformed = await post(base, { attemptSequence: 0 }, user(accountId));
      expect(malformed.status).toBe(400);

      // A SAML sign-in answered with a second factor names its link as well.
      const backupCode = await enrollFederatedAccount(accountId);
      const again = await startFederated({
        provider: 'saml',
        email: 'camille@atelier.example.test',
      });
      const twoStep = await post(
        `${federationBase}/saml/callback`,
        answer(again.redirect, again.browserBinding, new Date()).callback,
      );
      expect(twoStep.status).toBe(200);
      const twoStepReceipt = CompleteSamlSignInInternalResponse.parse(twoStep.body as unknown);
      secrets.push(twoStepReceipt.receipt);
      const challenged = await post(`${federationBase}/finish`, {
        receipt: twoStepReceipt.receipt,
        client,
      });
      expect(challenged.status).toBe(202);
      const challenge = InspectSignInChallengeInternalResponse.parse(challenged.body as unknown);
      secrets.push(challenge.token);
      const answered = issued(
        await post('/internal/v1/auth/sign-in/challenge/backup-code', {
          token: challenge.token,
          code: backupCode,
          client,
        }),
      );
      expect(answered.status).toBe(200);
      const secondFactor = FinishFederatedSignInInternalResponse.parse(answered.body as unknown);
      expect(
        await systemQuery('select saml_link_id from sessions where id = $1', [
          secondFactor.session.id,
        ]),
      ).toEqual([{ saml_link_id: used?.id }]);
    });

    it('serializes two SAML flows of one identity on the account, without a deadlock', async () => {
      const employee = `Employee.${randomUUID()}`;
      const accountId = await linkedAccount({ ...samlConnection, subject: employee });
      const memberId = randomUUID();
      liveMemberships.set(`${samlConnection.organizationId}/${accountId}`, {
        memberId,
        role: 'member',
        version: 1,
      });
      await systemQuery(
        `insert into memberships (id, organization_id, user_id, role, version)
         values ($1, $2, $3, 'member', 1)`,
        [memberId, samlConnection.organizationId, accountId],
      );
      const [linked] = await systemQuery<{ id: string }>(
        'select id from saml_account_links where user_id = $1',
        [accountId],
      );

      /** Starts a SAML flow and returns the callback its identity provider answers. */
      const samlCallback = async () => {
        const { browserBinding, redirect } = await startFederated({
          provider: 'saml',
          email: 'camille@atelier.example.test',
        });
        const relayState = redirect.searchParams.get('RelayState');
        const samlRequest = redirect.searchParams.get('SAMLRequest');
        if (relayState === null || samlRequest === null) throw new Error('Expected SAML state.');
        const xml = inflateRawSync(Buffer.from(samlRequest, 'base64')).toString('utf8');
        const requestId = /\bID="([^"]+)"/u.exec(xml)?.[1];
        if (requestId === undefined) throw new Error('Expected a SAML AuthnRequest ID.');
        const samlResponse = signedPost(samlIdp, {
          request: requestId,
          assertion: `_${randomUUID()}`,
          subject: employee,
        });
        secrets.push(relayState, samlResponse);
        return { browserBinding, relayState, samlResponse };
      };
      // The first flow has its receipt; the second is still at its callback.
      const first = await post(`${federationBase}/saml/callback`, await samlCallback());
      expect(first.status).toBe(200);
      const { receipt } = CompleteSamlSignInInternalResponse.parse(first.body as unknown);
      secrets.push(receipt);
      const second = await samlCallback();

      /** Waits until at least this many statements wait for a lock. */
      const waiters = async (count: number): Promise<void> => {
        await vi.waitFor(
          async () => {
            const [row] = await systemQuery<{ waiting: number }>(
              'select count(*)::int as waiting from pg_locks where not granted',
            );
            expect(row?.waiting).toBeGreaterThanOrEqual(count);
          },
          { timeout: 10_000, interval: 25 },
        );
      };

      // The account is held: the finish of the first flow queues on it, then the second callback.
      const holder = await migrator.connect();
      let finishing: Promise<Response> | undefined;
      let completing: Promise<Response> | undefined;
      try {
        await holder.query('begin');
        await holder.query('select 1 from users where id = $1 for update', [accountId]);
        finishing = post(`${federationBase}/finish`, { receipt, client });
        await waiters(1);
        completing = post(`${federationBase}/saml/callback`, second);
        await waiters(2);
        // The waiting callback holds no lock on the link: it locks the account first, as the
        // finish does.
        await holder.query("select set_config('app.system_access', 'on', true)");
        const probe = await holder.query(
          'select 1 from saml_account_links where id = $1 for update nowait',
          [linked?.id],
        );
        expect(probe.rowCount).toBe(1);
        await holder.query('commit');
      } finally {
        await holder.query('rollback').catch(() => undefined);
        holder.release();
      }
      const finished = issued(await finishing);
      const completed = await completing;
      expect(finished.status).toBe(200);
      expect(FinishFederatedSignInInternalResponse.parse(finished.body as unknown).user.id).toBe(
        accountId,
      );
      expect(completed.status).toBe(200);
      secrets.push(CompleteSamlSignInInternalResponse.parse(completed.body as unknown).receipt);
      expect(await federatedSessionCount(accountId)).toBe(1);
    });
  });

  describe('the internal token of the routes', () => {
    it('refuses a call without a token', async () => {
      const response = await request(app.getHttpServer())
        .post('/internal/v1/auth/sign-in-methods')
        .send({ email: camille.email });

      expect(response.status).toBe(401);
      expect(response.body).toMatchObject({ code: 'auth.token-missing' });
    });

    it('refuses every issuer but the API gateway', async () => {
      const calls = [
        request(app.getHttpServer())
          .post('/internal/v1/auth/sign-up')
          .set('Authorization', await bearer(anonymous, realtime))
          .send({ ...camille, password, acceptTerms: true }),
        request(app.getHttpServer())
          .post('/internal/v1/tokens/introspect')
          .set('Authorization', await bearer(system, realtime))
          .send({ token: 'x' }),
        request(app.getHttpServer())
          .get('/internal/v1/users/019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30')
          .set(
            'Authorization',
            await bearer(user('019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30'), realtime),
          ),
        request(app.getHttpServer())
          .delete('/internal/v1/sessions/019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60')
          .set(
            'Authorization',
            await bearer(user('019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30'), realtime),
          ),
      ];

      for (const response of await Promise.all(calls)) {
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ code: 'auth.issuer-not-allowed' });
      }
    });

    it('refuses an actor the route does not accept', async () => {
      const userClaims = user('019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30');
      const flows = await post(
        '/internal/v1/auth/sign-in-methods',
        { email: camille.email },
        userClaims,
      );
      const introspection = await post('/internal/v1/tokens/introspect', { token: 'x' }, anonymous);
      const reading = await request(app.getHttpServer())
        .get('/internal/v1/users/019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30')
        .set('Authorization', await bearer(system));
      const revocation = await request(app.getHttpServer())
        .delete('/internal/v1/sessions/019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60')
        .set('Authorization', await bearer(anonymous));

      for (const response of [flows, introspection, reading, revocation]) {
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ code: 'auth.actor-not-allowed' });
      }
    });
  });

  describe('POST /internal/v1/auth/sign-in-methods', () => {
    it('offers the password and the email code to any address', async () => {
      const response = await post('/internal/v1/auth/sign-in-methods', {
        email: 'nobody@ateliernord.fr',
      });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ methods: [{ type: 'password' }, { type: 'email-code' }] });
    });

    it('refuses an address that is not one', async () => {
      const response = await post('/internal/v1/auth/sign-in-methods', { email: 'camille' });

      expect(response.status).toBe(400);
      expect(response.headers['content-type']).toMatch(/^application\/problem\+json/u);
      expect(response.body).toMatchObject({ code: 'request.invalid' });
    });
  });

  describe('POST /internal/v1/auth/sign-up', () => {
    it('refuses the sign-up when the terms are not accepted', async () => {
      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        password,
        acceptTerms: false,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'auth.terms-not-accepted' });
    });

    it('refuses a password of fewer than 12 characters, with the minimum', async () => {
      secrets.push('court-11car');
      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        password: 'court-11car',
        acceptTerms: true,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({
        code: 'auth.password-too-short',
        details: { minLength: 12 },
      });
    });

    it('refuses a compromised password', async () => {
      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        password: 'Password1234',
        acceptTerms: true,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'auth.password-compromised' });
    });

    it('refuses a name made of spaces only', async () => {
      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        name: '   ',
        password,
        acceptTerms: true,
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'request.invalid' });
      expect(await eventCount('user.signed-up.v1')).toBe(0);
    });

    it('creates an unverified account and issues an email-verification code', async () => {
      const before = Date.now();
      const response = await post('/internal/v1/auth/sign-up', {
        name: '  Camille Martin ',
        email: 'Camille.Martin@AtelierNord.fr',
        password,
        acceptTerms: true,
        language: 'fr',
      });

      expect(response.status).toBe(202);
      const body = response.body as { email: string; expiresAt: string; resendAvailableAt: string };
      expect(body.email).toBe(camille.email);
      expect(Date.parse(body.expiresAt) - before).toBeGreaterThanOrEqual(10 * 60_000 - 1000);
      expect(Date.parse(body.expiresAt) - before).toBeLessThanOrEqual(10 * 60_000 + 5000);
      expect(Date.parse(body.resendAvailableAt) - before).toBeGreaterThanOrEqual(29_000);

      const users = await migrator.query<{
        id: string;
        name: string;
        email_verified_at: Date | null;
        version: number;
      }>('select id, name, email_verified_at, version from users where email = $1', [
        camille.email,
      ]);
      expect(users.rows).toEqual([
        { id: anyString, name: 'Camille Martin', email_verified_at: null, version: 1 },
      ]);
      camilleId = users.rows[0]?.id ?? '';
      const signedUp = await systemQuery<{ payload: Record<string, unknown> }>(
        `select payload from outbox_events where event_name = 'user.signed-up.v1'`,
      );
      expect(signedUp.map(({ payload }) => payload)).toEqual([
        expect.objectContaining({
          organizationId: null,
          actor: { type: 'user', id: camilleId },
          version: 1,
          userId: camilleId,
          email: camille.email,
          name: 'Camille Martin',
          language: 'fr',
        }),
      ]);
      const message = await issuedCode(camille.email, 'email-verification');
      expect(message).toEqual(
        containing({
          organizationId: null,
          actor: { type: 'system', id: 'identity-service' },
          version: 1,
          userId: camilleId,
          purpose: 'email-verification',
          code: matching(/^\d{6}$/u),
          expiresAt: body.expiresAt,
          recipient: { email: camille.email, name: 'Camille Martin' },
          language: 'fr',
        }),
      );
    });

    it('keeps no code in the outbox row of a sent one-time-code.issued.v1', async () => {
      const { code } = await issuedCode(camille.email, 'email-verification');
      const codes = await systemQuery<{
        payload: Record<string, unknown>;
        subject: string;
        stream: string;
        status: string;
      }>(
        `select payload, subject, stream, status from outbox_events
          where event_name = 'one-time-code.issued.v1'`,
      );

      expect(codes).toEqual([
        {
          subject: 'restricted.one-time-code.issued.v1',
          stream: 'EVENTS_RESTRICTED',
          status: 'sent',
          payload: {
            id: anyString,
            occurredAt: anyString,
            organizationId: null,
            actor: { type: 'system', id: 'identity-service' },
            version: 1,
            $redacted: true,
          },
        },
      ]);
      expect(JSON.stringify(codes)).not.toContain(code);
    });

    it('stores neither the password nor the code in clear', async () => {
      const code = await latestCode(camille.email, 'email-verification');
      const stored = await migrator.query<{ password_hash: string; code_hash: string }>(
        `select password_hash, code_hash from password_credentials
           join one_time_codes using (user_id) where user_id = $1`,
        [camilleId],
      );

      expect(stored.rows[0]?.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u);
      expect(JSON.stringify(stored.rows)).not.toContain(password);
      expect(JSON.stringify(stored.rows)).not.toContain(code);
    });

    it('throttles a new sign-up of the address for 30 seconds', async () => {
      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        password,
        acceptTerms: true,
      });

      expect(response.status).toBe(429);
      expect(response.body).toMatchObject({
        code: 'auth.code-throttled',
        details: { resendAvailableAt: anyString },
      });
      expect(Number(response.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(30);
    });

    it('signs an unverified address up again, keeping its account, with the next version', async () => {
      const first = await latestCode(camille.email, 'email-verification');
      await passThrottle(camille.email);

      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        password,
        acceptTerms: true,
        language: 'fr',
      });

      expect(response.status).toBe(202);
      const versions = await systemQuery<{ version: number; user_id: string }>(
        `select (payload->>'version')::int as version, payload->>'userId' as user_id
           from outbox_events where event_name = 'user.signed-up.v1' order by created_at`,
      );
      expect(versions).toEqual([
        { version: 1, user_id: camilleId },
        { version: 2, user_id: camilleId },
      ]);
      const current = await latestCode(camille.email, 'email-verification');
      // The code of the first email stopped working (unless the draw repeated it, one in a million).
      if (current !== first) {
        const old = await post('/internal/v1/auth/sign-up/verification', {
          email: camille.email,
          code: first,
          client,
        });
        expect(old.status).toBe(422);
        expect(old.body).toMatchObject({ code: 'auth.code-expired' });
      }
    });

    it('creates each account in the language of its sign-up, en without one, which the event and the code carry', async () => {
      const languages = [undefined, 'en', 'fr', 'FR-ca'] as const;
      const emails = languages.map(() => `atelier-nord-${randomUUID()}@ateliernord.fr`);

      for (const [index, language] of languages.entries()) {
        const response = await post('/internal/v1/auth/sign-up', {
          name: 'Camille Martin',
          email: emails[index],
          password,
          acceptTerms: true,
          ...(language === undefined ? {} : { language }),
        });
        expect(response.status).toBe(202);
      }

      const expected = ['en', 'en', 'fr', 'FR-ca'];
      const stored = await migrator.query<{ email: string; language: string }>(
        'select email, language from users where email = any($1)',
        [emails],
      );
      expect(
        emails.map((email) => stored.rows.find((row) => row.email === email)?.language),
      ).toEqual(expected);
      const signedUp = await systemQuery<{ email: string; language: string }>(
        `select payload->>'email' as email, payload->>'language' as language from outbox_events
          where event_name = 'user.signed-up.v1' and payload->>'email' = any($1)`,
        [emails],
      );
      expect(emails.map((email) => signedUp.find((row) => row.email === email)?.language)).toEqual(
        expected,
      );
      const codes: string[] = [];
      for (const email of emails) {
        codes.push((await issuedCode(email, 'email-verification')).language);
      }
      expect(codes).toEqual(expected);
    });

    it('replaces the language of an unverified account on a repeated sign-up, en without one', async () => {
      const email = `atelier-nord-${randomUUID()}@ateliernord.fr`;
      const signUp = (language?: string) =>
        post('/internal/v1/auth/sign-up', {
          name: 'Camille Martin',
          email,
          password,
          acceptTerms: true,
          ...(language === undefined ? {} : { language }),
        });
      expect((await signUp('FR-ca')).status).toBe(202);
      expect((await issuedCode(email, 'email-verification')).language).toBe('FR-ca');
      await passThrottle(email);

      expect((await signUp()).status).toBe(202);

      const stored = await migrator.query<{ language: string }>(
        'select language from users where email = $1',
        [email],
      );
      expect(stored.rows).toEqual([{ language: 'en' }]);
      const signedUp = await systemQuery<{ version: number; language: string }>(
        `select (payload->>'version')::int as version, payload->>'language' as language
           from outbox_events where event_name = 'user.signed-up.v1' and payload->>'email' = $1
          order by created_at`,
        [email],
      );
      expect(signedUp).toEqual([
        { version: 1, language: 'FR-ca' },
        { version: 2, language: 'en' },
      ]);
      expect((await issuedCode(email, 'email-verification')).language).toBe('en');
    });

    it('signs up in en with a language the BCP 47 parser refuses, and keeps the language and region of an over-long one', async () => {
      const cases = [
        { language: 'fr\u0000', expected: 'en' },
        { language: 'fr-u', expected: 'en' },
        { language: 'fr-FR-u-ca-gregory-hc-h23-nu-latn-tz-frpar', expected: 'fr-FR' },
      ].map((entry) => ({ ...entry, email: `atelier-nord-${randomUUID()}@ateliernord.fr` }));

      for (const { email, language } of cases) {
        const response = await post('/internal/v1/auth/sign-up', {
          name: 'Camille Martin',
          email,
          password,
          acceptTerms: true,
          language,
        });
        expect(response.status).toBe(202);
      }

      for (const { email, expected } of cases) {
        const stored = await migrator.query<{ language: string }>(
          'select language from users where email = $1',
          [email],
        );
        expect(stored.rows).toEqual([{ language: expected }]);
        const signedUp = await systemQuery<{ language: string }>(
          `select payload->>'language' as language from outbox_events
            where event_name = 'user.signed-up.v1' and payload->>'email' = $1`,
          [email],
        );
        expect(signedUp).toEqual([{ language: expected }]);
        expect((await issuedCode(email, 'email-verification')).language).toBe(expected);
      }
    });
  });

  describe('POST /internal/v1/auth/sign-up/code', () => {
    it('answers the same for an address without an account, and issues nothing', async () => {
      const before = await eventCount('one-time-code.issued.v1');
      const response = await post('/internal/v1/auth/sign-up/code', {
        email: 'nobody@ateliernord.fr',
      });

      expect(response.status).toBe(202);
      expect(response.body).toEqual({
        email: 'nobody@ateliernord.fr',
        expiresAt: anyString,
        resendAvailableAt: anyString,
      });
      expect(await eventCount('one-time-code.issued.v1')).toBe(before);
    });

    it('throttles the address within 30 seconds, account or not', async () => {
      const response = await post('/internal/v1/auth/sign-up/code', {
        email: 'nobody@ateliernord.fr',
      });

      expect(response.status).toBe(429);
      expect(response.body).toMatchObject({ code: 'auth.code-throttled' });
      expect(response.headers['retry-after']).toBeDefined();
    });

    it('issues a new code to an unverified account, replacing the previous one', async () => {
      const previous = await latestCode(camille.email, 'email-verification');
      await passThrottle(camille.email);

      const response = await post('/internal/v1/auth/sign-up/code', { email: camille.email });

      expect(response.status).toBe(202);
      const current = await latestCode(camille.email, 'email-verification');
      const working = await migrator.query<{ count: number }>(
        `select count(*)::int as count from one_time_codes
          where user_id = $1 and consumed_at is null and replaced_at is null`,
        [camilleId],
      );
      expect(working.rows).toEqual([{ count: 1 }]);
      if (previous !== current) {
        const old = await post('/internal/v1/auth/sign-up/verification', {
          email: camille.email,
          code: previous,
          client,
        });
        expect(old.status).toBe(422);
        expect(old.body).toMatchObject({ code: 'auth.code-expired' });
      }
    });
  });

  describe('POST /internal/v1/auth/sign-up/verification', () => {
    it('refuses a malformed code', async () => {
      const response = await post('/internal/v1/auth/sign-up/verification', {
        email: camille.email,
        code: '48291',
        client,
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'request.invalid' });
    });

    it('refuses a wrong code', async () => {
      const code = await latestCode(camille.email, 'email-verification');
      const response = await post('/internal/v1/auth/sign-up/verification', {
        email: camille.email,
        code: wrong(code),
        client,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'auth.code-invalid' });
    });

    it('answers like a wrong code for an address without an account', async () => {
      const response = await post('/internal/v1/auth/sign-up/verification', {
        email: 'nobody@ateliernord.fr',
        code: '482913',
        client,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'auth.code-invalid' });
    });

    it('verifies the address with the password of its latest sign-up and opens a session that ends with the browser', async () => {
      const code = await latestCode(camille.email, 'email-verification');
      const before = Date.now();

      const response = issued(
        await post('/internal/v1/auth/sign-up/verification', {
          email: camille.email,
          code,
          password,
          client,
        }),
      );

      expect(response.status).toBe(200);
      const body = response.body as {
        token: string;
        session: { id: string; expiresAt: string; persistent: boolean };
        user: Record<string, unknown>;
      };
      expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(body.session.persistent).toBe(false);
      expect(Date.parse(body.session.expiresAt) - before).toBeGreaterThan(29 * 24 * 60 * 60_000);
      expect(body.user).toEqual({
        id: camilleId,
        name: 'Camille Martin',
        email: camille.email,
        language: 'fr',
        displayName: null,
        jobTitle: null,
        timeZone: 'Europe/Paris',
        dateFormat: 'numeric',
        weekStart: 'monday',
        listDensity: 'standard',
        reducedMotion: false,
        singleKeyShortcuts: true,
        passwordChangedAt: anyString,
        version: 3,
      });
      expect(body).toMatchObject({ deletionCancelled: false });
      const verified = await systemQuery<{ payload: Record<string, unknown> }>(
        `select payload from outbox_events where event_name = 'user.email-verified.v1'`,
      );
      expect(verified.map(({ payload }) => payload)).toEqual([
        expect.objectContaining({
          organizationId: null,
          actor: { type: 'user', id: camilleId },
          version: 3,
          userId: camilleId,
          email: camille.email,
        }),
      ]);
      const sessions = await systemQuery<Record<string, unknown>>(
        `select token_hash, ip_address, user_agent, browser, operating_system, device_type, persistent
           from sessions where id = $1`,
        [body.session.id],
      );
      expect(sessions).toEqual([
        {
          token_hash: matching(/^[0-9a-f]{64}$/u),
          ip_address: client.ipAddress,
          user_agent: client.userAgent,
          browser: 'Firefox 145',
          operating_system: 'Windows',
          device_type: 'desktop',
          persistent: false,
        },
      ]);
      expect(JSON.stringify(sessions)).not.toContain(body.token);
    });

    it('refuses the code once used, and a verified address awaits no code', async () => {
      const code = await latestCode(camille.email, 'email-verification');
      const response = await post('/internal/v1/auth/sign-up/verification', {
        email: camille.email,
        code,
        client,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'auth.code-invalid' });
    });

    it('refuses an expired code, and a code after five wrong attempts', async () => {
      const expiring = { name: 'Camille Martin', email: 'camille.martin+expiry@ateliernord.fr' };
      expect(
        (await post('/internal/v1/auth/sign-up', { ...expiring, password, acceptTerms: true }))
          .status,
      ).toBe(202);
      const code = await latestCode(expiring.email, 'email-verification');
      await migrator.query(
        `update one_time_codes set expires_at = now() - interval '1 second'
          where user_id = (select id from users where email = $1)`,
        [expiring.email],
      );
      const expired = await post('/internal/v1/auth/sign-up/verification', {
        email: expiring.email,
        code,
        client,
      });
      expect(expired.status).toBe(422);
      expect(expired.body).toMatchObject({ code: 'auth.code-expired' });

      await passThrottle(expiring.email);
      expect((await post('/internal/v1/auth/sign-up/code', { email: expiring.email })).status).toBe(
        202,
      );
      const fresh = await latestCode(expiring.email, 'email-verification');
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const response = await post('/internal/v1/auth/sign-up/verification', {
          email: expiring.email,
          code: wrong(fresh),
          client,
        });
        expect(response.body).toMatchObject({ code: 'auth.code-invalid' });
      }
      const exhausted = await post('/internal/v1/auth/sign-up/verification', {
        email: expiring.email,
        code: fresh,
        client,
      });
      expect(exhausted.status).toBe(422);
      expect(exhausted.body).toMatchObject({ code: 'auth.code-expired' });
    });

    it('refuses the sign-up of a verified address', async () => {
      await passThrottle(camille.email);
      const response = await post('/internal/v1/auth/sign-up', {
        ...camille,
        password,
        acceptTerms: true,
      });

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ code: 'auth.email-taken' });
    });
  });

  describe('the verification bound to the password of the latest sign-up', () => {
    /**
     * Signs an address up with the terms accepted.
     *
     * @param email - The address.
     * @param signUpPassword - The password of the sign-up.
     * @param name - The full name of the sign-up.
     * @returns The status of the answer.
     */
    async function signUp(
      email: string,
      signUpPassword: string,
      name: string = camille.name,
    ): Promise<number> {
      const response = await post('/internal/v1/auth/sign-up', {
        name,
        email,
        password: signUpPassword,
        acceptTerms: true,
      });
      return response.status;
    }

    /**
     * Verifies a sign-up, with the password of the sign-up form when one is given.
     *
     * @param email - The address.
     * @param code - The code typed.
     * @param signUpPassword - The password sent, or none.
     * @returns The response.
     */
    async function verification(
      email: string,
      code: string,
      signUpPassword?: string,
    ): Promise<Response> {
      return post('/internal/v1/auth/sign-up/verification', {
        email,
        code,
        ...(signUpPassword === undefined ? {} : { password: signUpPassword }),
        client,
      });
    }

    /**
     * Reads the stored sign-up count and verified flag of an address.
     *
     * @param email - The address.
     * @returns Its row.
     */
    async function account(email: string): Promise<unknown[]> {
      const rows = await migrator.query<{ sign_up_count: number; verified: boolean }>(
        `select sign_up_count, email_verified_at is not null as verified from users where email = $1`,
        [email],
      );
      return rows.rows;
    }

    it('refuses the latest code with the password of an earlier sign-up, stops the code, and lets the owner sign up again', async () => {
      const email = 'camille.martin+takeover@ateliernord.fr';
      expect(await signUp(email, password)).toBe(202);
      await passThrottle(email);
      expect(await signUp(email, otherPassword, 'C. Martin')).toBe(202);
      const code = await latestCode(email, 'email-verification');

      const replaced = await verification(email, code, password);
      expect(replaced.status).toBe(422);
      expect(replaced.headers['content-type']).toMatch(/^application\/problem\+json/u);
      expect(replaced.body).toEqual({
        type: 'about:blank',
        title: 'Unprocessable Content',
        status: 422,
        code: 'auth.sign-up-replaced',
      });
      const retried = await verification(email, code, otherPassword);
      expect(retried.status).toBe(422);
      expect(retried.body).toMatchObject({ code: 'auth.code-expired' });
      expect(await account(email)).toEqual([{ sign_up_count: 2, verified: false }]);

      await passThrottle(email);
      expect(await signUp(email, password)).toBe(202);
      const verified = issued(
        await verification(email, await latestCode(email, 'email-verification'), password),
      );
      expect(verified.status).toBe(200);
      expect(verified.body).toMatchObject({
        user: { email, name: camille.name, version: 4 },
      });
      expect(await account(email)).toEqual([{ sign_up_count: 3, verified: true }]);

      const intruder = await post('/internal/v1/auth/sign-in', {
        email,
        password: otherPassword,
        client,
      });
      expect(intruder.status).toBe(422);
      expect(intruder.body).toMatchObject({ code: 'auth.invalid-credentials' });
      const owner = issued(await post('/internal/v1/auth/sign-in', { email, password, client }));
      expect(owner.status).toBe(200);
    });

    it('refuses a verification without a password once the address was signed up again, and stops the code', async () => {
      const email = 'camille.martin+again@ateliernord.fr';
      expect(await signUp(email, password)).toBe(202);
      await passThrottle(email);
      expect(await signUp(email, password)).toBe(202);
      const code = await latestCode(email, 'email-verification');

      const refused = await verification(email, code);
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'auth.sign-up-replaced' });
      const retried = await verification(email, code, password);
      expect(retried.status).toBe(422);
      expect(retried.body).toMatchObject({ code: 'auth.code-expired' });
      expect(await account(email)).toEqual([{ sign_up_count: 2, verified: false }]);
    });

    it('verifies an address signed up once by its code alone', async () => {
      const email = 'camille.martin+once@ateliernord.fr';
      expect(await signUp(email, password)).toBe(202);

      const response = issued(
        await verification(email, await latestCode(email, 'email-verification')),
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ user: { email, version: 2 } });
      expect(await account(email)).toEqual([{ sign_up_count: 1, verified: true }]);
    });

    it('answers a wrong code with auth.code-invalid whatever the password, and keeps the code', async () => {
      const email = 'camille.martin+wrong-code@ateliernord.fr';
      expect(await signUp(email, password)).toBe(202);
      await passThrottle(email);
      expect(await signUp(email, otherPassword)).toBe(202);
      const code = await latestCode(email, 'email-verification');

      for (const sent of [password, otherPassword, undefined]) {
        const response = await verification(email, wrong(code), sent);
        expect(response.status).toBe(422);
        expect(response.body).toMatchObject({ code: 'auth.code-invalid' });
      }

      const right = issued(await verification(email, code, otherPassword));
      expect(right.status).toBe(200);
    });

    it('never logs the password sent with a verification', () => {
      expect(logLines.length).toBeGreaterThan(0);
      expect(
        logLines.filter((line) => line.includes(password) || line.includes(otherPassword)),
      ).toEqual([]);
    });
  });

  describe('POST /internal/v1/auth/sign-in', () => {
    it('signs in with the password and keeps the session 30 days when asked', async () => {
      const before = Date.now();
      const response = issued(
        await post('/internal/v1/auth/sign-in', {
          email: camille.email,
          password,
          rememberMe: true,
          client,
        }),
      );

      expect(response.status).toBe(200);
      const body = response.body as {
        token: string;
        session: { id: string; expiresAt: string; persistent: boolean };
        user: { id: string; version: number };
      };
      expect(body.session.persistent).toBe(true);
      expect(Date.parse(body.session.expiresAt) - before).toBeGreaterThanOrEqual(
        30 * 24 * 60 * 60_000 - 1000,
      );
      expect(Date.parse(body.session.expiresAt) - before).toBeLessThanOrEqual(
        30 * 24 * 60 * 60_000 + 5000,
      );
      expect(body.user).toMatchObject({ id: camilleId, version: 3 });
      camilleToken = body.token;
      camilleSessionId = body.session.id;
    });

    it('counts the failures down, then locks the address for 15 minutes', async () => {
      const remaining: unknown[] = [];
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const response = await post('/internal/v1/auth/sign-in', {
          email: camille.email,
          password: 'not-the-password-of-camille',
          client,
        });
        expect(response.status).toBe(422);
        expect(response.body).toMatchObject({ code: 'auth.invalid-credentials' });
        remaining.push(
          (response.body as { details: { remainingAttempts: number } }).details.remainingAttempts,
        );
      }
      expect(remaining).toEqual([4, 3, 2, 1]);

      const before = Date.now();
      const last = await post('/internal/v1/auth/sign-in', {
        email: camille.email,
        password: 'not-the-password-of-camille',
        client,
      });
      expect(last.status).toBe(429);
      expect(last.body).toMatchObject({ code: 'auth.account-locked' });
      const lockedUntil = Date.parse(
        (last.body as { details: { lockedUntil: string } }).details.lockedUntil,
      );
      expect(lockedUntil - before).toBeGreaterThanOrEqual(15 * 60_000 - 1000);
      expect(lockedUntil - before).toBeLessThanOrEqual(15 * 60_000 + 5000);
      expect(Number(last.headers['retry-after'])).toBeGreaterThan(14 * 60);

      const right = await post('/internal/v1/auth/sign-in', {
        email: camille.email,
        password,
        client,
      });
      expect(right.status).toBe(429);
      expect(right.body).toMatchObject({ code: 'auth.account-locked' });
    });

    it('counts the failures of an address without an account the same way', async () => {
      const response = await post('/internal/v1/auth/sign-in', {
        email: 'nobody@ateliernord.fr',
        password,
        client,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({
        code: 'auth.invalid-credentials',
        details: { remainingAttempts: 4 },
      });
    });

    it('refuses the right password of an unverified account', async () => {
      const pending = { name: 'Camille Martin', email: 'camille.martin+pending@ateliernord.fr' };
      expect(
        (await post('/internal/v1/auth/sign-up', { ...pending, password, acceptTerms: true }))
          .status,
      ).toBe(202);

      const response = await post('/internal/v1/auth/sign-in', {
        email: pending.email,
        password,
        client,
      });

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'auth.email-not-verified' });
    });

    it('resets the count after a successful sign-in', async () => {
      const expiring = 'camille.martin+expiry@ateliernord.fr';
      await post('/internal/v1/auth/sign-in', {
        email: expiring,
        password: 'not-the-password',
        client,
      });
      const second = await post('/internal/v1/auth/sign-in', {
        email: expiring,
        password: 'not-the-password',
        client,
      });
      expect(second.body).toMatchObject({ details: { remainingAttempts: 3 } });

      // The account of this address is not verified: the right password resets the count all the same.
      expect(
        (await post('/internal/v1/auth/sign-in', { email: expiring, password, client })).status,
      ).toBe(403);
      const after = await post('/internal/v1/auth/sign-in', {
        email: expiring,
        password: 'not-the-password',
        client,
      });
      expect(after.body).toMatchObject({ details: { remainingAttempts: 4 } });
    });
  });

  describe('POST /internal/v1/auth/sign-in/code and its verification', () => {
    it('issues a sign-in code to a verified account, and answers the same otherwise', async () => {
      // The throttle of an address is shared by its sign-up and sign-in codes.
      await passThrottle(camille.email);
      const before = await eventCount('one-time-code.issued.v1');

      const verified = await post('/internal/v1/auth/sign-in/code', { email: camille.email });
      const unknown = await post('/internal/v1/auth/sign-in/code', {
        email: 'someone@ateliernord.fr',
      });

      expect(verified.status).toBe(202);
      expect(unknown.status).toBe(202);
      expect(Object.keys(unknown.body as object).sort()).toEqual(
        Object.keys(verified.body as object).sort(),
      );
      expect(await eventCount('one-time-code.issued.v1')).toBe(before + 1);
    });

    it('throttles the sign-in code of the address for 30 seconds', async () => {
      const response = await post('/internal/v1/auth/sign-in/code', { email: camille.email });

      expect(response.status).toBe(429);
      expect(response.body).toMatchObject({ code: 'auth.code-throttled' });
    });

    it('refuses a wrong code and an address without a verified account', async () => {
      const code = await latestCode(camille.email, 'sign-in');
      const wrongCode = await post('/internal/v1/auth/sign-in/code/verification', {
        email: camille.email,
        code: wrong(code),
        client,
      });
      const unknown = await post('/internal/v1/auth/sign-in/code/verification', {
        email: 'camille.martin+pending@ateliernord.fr',
        code,
        client,
      });

      expect(wrongCode.status).toBe(422);
      expect(wrongCode.body).toMatchObject({ code: 'auth.code-invalid' });
      expect(unknown.status).toBe(422);
      expect(unknown.body).toMatchObject({ code: 'auth.code-invalid' });
    });

    it('signs in with the code, even while the password sign-in is locked', async () => {
      const code = await latestCode(camille.email, 'sign-in');

      const response = issued(
        await post('/internal/v1/auth/sign-in/code/verification', {
          email: camille.email,
          code,
          rememberMe: false,
          client: { ipAddress: '2001:db8::1', userAgent: null },
        }),
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        session: { persistent: false },
        user: { id: camilleId, email: camille.email },
      });
    });

    it('refuses the code once used', async () => {
      const code = await latestCode(camille.email, 'sign-in');
      const response = await post('/internal/v1/auth/sign-in/code/verification', {
        email: camille.email,
        code,
        client,
      });

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'auth.code-expired' });
    });
  });

  describe('POST /internal/v1/tokens/introspect', () => {
    it('answers an active session with its subject', async () => {
      const response = await post(
        '/internal/v1/tokens/introspect',
        { token: camilleToken },
        system,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        active: true,
        tokenType: 'session',
        sessionId: camilleSessionId,
        userId: camilleId,
        organizationId: null,
        role: null,
        scopes: ['tasks:read', 'tasks:write', 'members:read', 'webhooks:manage'],
        expiresAt: anyString,
      });
    });

    it('answers inactive for an unknown or a malformed token, never an error', async () => {
      const unknown = await post(
        '/internal/v1/tokens/introspect',
        { token: 'A'.repeat(43) },
        system,
      );
      const malformed = await post(
        '/internal/v1/tokens/introspect',
        { token: 'not a token' },
        system,
      );

      expect(unknown.status).toBe(200);
      expect(unknown.body).toEqual({ active: false });
      expect(malformed.status).toBe(200);
      expect(malformed.body).toEqual({ active: false });
    });

    it('refuses a body without a token', async () => {
      const response = await post('/internal/v1/tokens/introspect', {}, system);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'request.invalid' });
    });

    it('records the activity, and ends a session after 12 hours without it', async () => {
      // The password sign-in of Camille is locked by an earlier test: end the lockout.
      await migrator.query('delete from sign_in_attempts where email = $1', [camille.email]);
      const session = issued(
        await post('/internal/v1/auth/sign-in', {
          email: camille.email,
          password,
          rememberMe: true,
          client,
        }),
      );
      const {
        token,
        session: { id },
      } = session.body as { token: string; session: { id: string } };

      await systemQuery(
        `update sessions set last_active_at = last_active_at - interval '11 hours' where id = $1`,
        [id],
      );
      expect((await post('/internal/v1/tokens/introspect', { token }, system)).body).toMatchObject({
        active: true,
      });
      const touched = await systemQuery<{ idle: number }>(
        `select extract(epoch from now() - last_active_at)::int as idle from sessions where id = $1`,
        [id],
      );
      expect(touched[0]?.idle).toBeLessThan(60);

      await systemQuery(
        `update sessions set last_active_at = last_active_at - interval '12 hours 1 second' where id = $1`,
        [id],
      );
      expect((await post('/internal/v1/tokens/introspect', { token }, system)).body).toEqual({
        active: false,
      });
    });
  });

  describe('the desktop sign-in handoff without IDENTITY_DESKTOP_HANDOFF_EPOCH', () => {
    it('answers 404 http.not-found on every handoff route, before the body is read', async () => {
      const calls = [
        [`/internal/v1/sessions/${camilleSessionId}/desktop-handoff-approvals`, user(camilleId)],
        [
          `/internal/v1/sessions/${camilleSessionId}/desktop-handoff-approvals/sso`,
          user(camilleId),
        ],
        [
          `/internal/v1/sessions/${camilleSessionId}/desktop-handoff-approvals/sso/finish`,
          user(camilleId),
        ],
        [`/internal/v1/sessions/${camilleSessionId}/desktop-handoffs`, user(camilleId)],
        ['/internal/v1/auth/desktop-handoffs/redemption', anonymous],
      ] as const;

      for (const [path, claims] of calls) {
        const response = await request(app.getHttpServer())
          .post(path)
          .set('Authorization', await bearer(claims))
          .send({});

        expect(response.status).toBe(404);
        expect(response.body).toMatchObject({ code: 'http.not-found' });
      }
    });
  });

  describe('DELETE /internal/v1/sessions/{sessionId}', () => {
    it('refuses a session of another user, and an unknown one', async () => {
      const other = await request(app.getHttpServer())
        .delete(`/internal/v1/sessions/${camilleSessionId}`)
        .set('Authorization', await bearer(user('019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30')));
      const unknown = await request(app.getHttpServer())
        .delete('/internal/v1/sessions/019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60')
        .set('Authorization', await bearer(user(camilleId)));

      expect(other.status).toBe(404);
      expect(other.body).toMatchObject({ code: 'session.not-found' });
      expect(unknown.status).toBe(404);
      expect(unknown.body).toMatchObject({ code: 'session.not-found' });
    });

    it('refuses an id that is not a UUID', async () => {
      const response = await request(app.getHttpServer())
        .delete('/internal/v1/sessions/not-a-uuid')
        .set('Authorization', await bearer(user(camilleId)));

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'request.invalid' });
    });

    it('revokes the session: its token introspects as inactive from the next call', async () => {
      const response = await request(app.getHttpServer())
        .delete(`/internal/v1/sessions/${camilleSessionId}`)
        .set('Authorization', await bearer(user(camilleId)));

      expect(response.status).toBe(204);
      expect(
        (await post('/internal/v1/tokens/introspect', { token: camilleToken }, system)).body,
      ).toEqual({ active: false });
      const revoked = await systemQuery<{ payload: Record<string, unknown> }>(
        `select payload from outbox_events where event_name = 'session.revoked.v1'`,
      );
      expect(revoked.map(({ payload }) => payload)).toEqual([
        expect.objectContaining({
          organizationId: null,
          actor: { type: 'user', id: camilleId },
          version: 2,
          sessionId: camilleSessionId,
          userId: camilleId,
        }),
      ]);
    });

    it('answers 204 again for a session already ended, and emits nothing', async () => {
      const response = await request(app.getHttpServer())
        .delete(`/internal/v1/sessions/${camilleSessionId}`)
        .set('Authorization', await bearer(user(camilleId)));

      expect(response.status).toBe(204);
      expect(await eventCount('session.revoked.v1')).toBe(1);
    });
  });

  describe('GET /internal/v1/users/{userId}', () => {
    it('reads the account of the actor, with its version as ETag', async () => {
      const response = await request(app.getHttpServer())
        .get(`/internal/v1/users/${camilleId}`)
        .set('Authorization', await bearer(user(camilleId)));

      expect(response.status).toBe(200);
      expect(response.headers.etag).toBe('"3"');
      expect(response.body).toEqual({
        id: camilleId,
        name: 'Camille Martin',
        email: camille.email,
        language: 'fr',
        displayName: null,
        jobTitle: null,
        timeZone: 'Europe/Paris',
        dateFormat: 'numeric',
        weekStart: 'monday',
        listDensity: 'standard',
        reducedMotion: false,
        singleKeyShortcuts: true,
        passwordChangedAt: anyString,
        version: 3,
      });
    });

    it('answers not found for another account and for an unknown one', async () => {
      const other = await request(app.getHttpServer())
        .get(`/internal/v1/users/${camilleId}`)
        .set('Authorization', await bearer(user('019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30')));
      const unknown = await request(app.getHttpServer())
        .get('/internal/v1/users/019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30')
        .set('Authorization', await bearer(user('019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30')));

      for (const response of [other, unknown]) {
        expect(response.status).toBe(404);
        expect(response.body).toMatchObject({ code: 'user.not-found' });
      }
    });

    it('refuses an id that is not a UUID', async () => {
      const response = await request(app.getHttpServer())
        .get('/internal/v1/users/camille')
        .set('Authorization', await bearer(user(camilleId)));

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'request.invalid' });
    });
  });

  describe('concurrent requests and the hourly cap', () => {
    it('counts every one of parallel wrong passwords of an address', async () => {
      const attempts = await Promise.all(
        Array.from({ length: 5 }, () =>
          post('/internal/v1/auth/sign-in', {
            email: 'concurrent@ateliernord.fr',
            password: 'not-the-password',
            client,
          }),
        ),
      );

      const codes = attempts.map((response) => (response.body as { code: string }).code).sort();
      const remaining = attempts
        .map(
          (response) =>
            (response.body as { details?: { remainingAttempts?: number } }).details
              ?.remainingAttempts,
        )
        .filter((left) => left !== undefined)
        .sort();
      expect(codes).toEqual([
        'auth.account-locked',
        'auth.invalid-credentials',
        'auth.invalid-credentials',
        'auth.invalid-credentials',
        'auth.invalid-credentials',
      ]);
      expect(remaining).toEqual([1, 2, 3, 4]);
    });

    it('counts every one of parallel wrong codes, which then stop the code', async () => {
      const pending = 'camille.martin+pending@ateliernord.fr';
      const code = await latestCode(pending, 'email-verification');

      const attempts = await Promise.all(
        Array.from({ length: 5 }, () =>
          post('/internal/v1/auth/sign-up/verification', {
            email: pending,
            code: wrong(code),
            client,
          }),
        ),
      );

      expect(attempts.map((response) => (response.body as { code: string }).code)).toEqual(
        Array.from({ length: 5 }, () => 'auth.code-invalid'),
      );
      const right = await post('/internal/v1/auth/sign-up/verification', {
        email: pending,
        code,
        client,
      });
      expect(right.body).toMatchObject({ code: 'auth.code-expired' });
    });

    it('accepts 5 code requests of an address in an hour, then refuses until the hour ends', async () => {
      const capped = 'cap@ateliernord.fr';
      const before = Date.now();
      for (let request_ = 0; request_ < 5; request_ += 1) {
        expect((await post('/internal/v1/auth/sign-in/code', { email: capped })).status).toBe(202);
        await passThrottle(capped);
      }

      const refused = await post('/internal/v1/auth/sign-up/code', { email: capped });

      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'auth.code-throttled' });
      const availableAt = Date.parse(
        (refused.body as { details: { resendAvailableAt: string } }).details.resendAvailableAt,
      );
      expect(availableAt - before).toBeGreaterThan(59 * 60_000);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(59 * 60);
    });
  });

  describe('the unit of work', () => {
    it('rolls back federated receipt and session together and redeems it once under concurrency', async () => {
      const runner = app.get<SystemTransactionRunner>(SystemTransactionRunner);
      const accounts = new SystemAccountsUnitOfWork(
        runner,
        app.get(OutboxWriter),
        app.get(OutboxRelay),
        app.get(JobProducer),
      );
      const openSession = app.get(OpenSession, { strict: false });
      const connection = { provider: 'google', issuer: 'https://accounts.google.com' } as const;
      const identity = { ...connection, subject: 'local-federated-receipt-subject' };
      const now = new Date();
      const stateHash = digestFederatedCredential('local-transaction-state');
      const browserBindingHash = digestFederatedCredential('local-transaction-browser');
      const receiptHash = digestFederatedCredential('local-transaction-receipt');
      const flow = FederatedSignInFlow.issue(
        { id: randomUUID(), connection, stateHash, browserBindingHash, persistent: true },
        now,
      );
      const user = await accounts.run((store) =>
        store.users.insert(
          User.register(EmailAddress.of('sso-unit-of-work@example.test'), 'Camille Martin', now),
        ),
      );
      await runner.run(async (scope) => {
        await scope.client.query('update users set email_verified_at = now() where id = $1', [
          user.id,
        ]);
        const flows = new DrizzleFederatedSignInFlowRepository(scope);
        const link = await new DrizzleFederatedAccountLinkRepository(scope).insert(
          user.id,
          identity,
        );
        if (link === null) throw new Error('Expected a federation link.');
        await flows.insert(flow);
        const opened = await flows.findByStateHash(stateHash);
        if (opened === null) throw new Error('Expected an open flow.');
        expect(
          await flows.save(
            opened.flow.claim(
              { provider: connection.provider, stateHash, browserBindingHash },
              now,
            ),
            opened.version,
          ),
        ).toBe(true);
        const claimed = await flows.findByStateHash(stateHash);
        if (claimed === null) throw new Error('Expected a claimed flow.');
        expect(
          await flows.save(
            claimed.flow.complete(
              { connection, subject: identity.subject },
              link,
              receiptHash,
              now,
            ),
            claimed.version,
          ),
        ).toBe(true);
      });

      const work = new SystemFederatedFinishUnitOfWork(runner, accounts, {
        isAllowed: () => {
          expect(() => {
            assertNoActiveTransaction();
          }).toThrow();
          return Promise.resolve(true);
        },
        isLinkConfigured: () => true,
        activeMembershipId: () => Promise.resolve(null),
      });
      const redeem = (rollback: boolean) =>
        work.run(async (store) => {
          const locked = await store.findByReceiptHash(receiptHash);
          const phase = locked?.flow.snapshot.phase;
          if (
            locked === null ||
            phase?.kind !== 'complete' ||
            phase.continuation.redeemedAtMs !== null
          ) {
            return false;
          }
          const account = await store.users.lock(user.id);
          const link = await store.findLink(identity);
          const result = locked.flow.redeem(
            receiptHash,
            {
              account: account === null ? null : { id: account.id, enabled: account.isVerified },
              link,
              activeMembership: null,
              maySignIn: await store.isAllowed(user.id, connection),
              twoStep: 'not-required',
            },
            now,
          );
          expect(result.decision.kind).toBe('session');
          expect(await store.save(result.flow, locked.version)).toBe(true);
          await openSession.execute({
            userId: user.id,
            persistent: true,
            client,
            newDeviceNotice: null,
            authentication: null,
          });
          if (rollback) throw new Error('Rollback receipt and session.');
          return true;
        });

      const countSessions = async (): Promise<number | undefined> => {
        const [result] = await systemQuery<{ count: number }>(
          'select count(*)::int as count from sessions where user_id = $1',
          [user.id],
        );
        return result?.count;
      };
      await expect(redeem(true)).rejects.toThrow('Rollback receipt and session.');
      await expect(countSessions()).resolves.toBe(0);
      expect((await Promise.all([redeem(false), redeem(false)])).sort()).toEqual([false, true]);
      await expect(countSessions()).resolves.toBe(1);
    });

    it('lets a federated challenge finish only through the configured Microsoft application', async () => {
      const runner = app.get<SystemTransactionRunner>(SystemTransactionRunner);
      const microsoft = {
        provider: 'microsoft',
        issuer: 'https://login.microsoftonline.com/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/v2.0',
      } as const;
      /** The deployment now configures the second application registration of the tenant. */
      const catalog = {
        find: (provider: string) =>
          provider === 'microsoft'
            ? {
                connection: microsoft,
                clientId: 'atelier-nord-microsoft-app-2',
                authorizationUrl: () => new URL('https://login.microsoftonline.com/authorize'),
                verify: () => Promise.reject(new Error('Not called.')),
              }
            : null,
      };
      const accounts = new SystemAccountsUnitOfWork(
        runner,
        app.get(OutboxWriter),
        app.get(OutboxRelay),
        app.get(JobProducer),
        {
          isAllowed: () => Promise.resolve(true),
          isLinkConfigured: ({ identity, clientId }) =>
            identity.provider === 'saml' || isConfiguredSocialLink(catalog, { identity, clientId }),
          activeMembershipId: () => Promise.resolve(null),
        },
      );
      /** A verified account linked to Microsoft through `clientId`, and the challenge binding. */
      const challengeFor = async (clientId: string | null) => {
        const now = new Date();
        const user = await accounts.run((store) =>
          store.users.insert(
            User.register(EmailAddress.of(`ms-${randomUUID()}@example.test`), 'Camille', now),
          ),
        );
        const link = await runner.run(async (scope) => {
          await scope.client.query('update users set email_verified_at = now() where id = $1', [
            user.id,
          ]);
          return new DrizzleFederatedAccountLinkRepository(scope).insertSocial(
            user.id,
            { ...microsoft, subject: `ms-${randomUUID()}` },
            clientId,
            null,
          );
        });
        if (link === null) throw new Error('Expected a Microsoft link.');
        return accounts.run((store) =>
          store.mayFinishFederatedChallenge(user.id, { connection: microsoft, linkId: link.id }),
        );
      };
      await expect(challengeFor('atelier-nord-microsoft-app-2')).resolves.toBe(true);
      // Issued under the replaced registration, or before applications were recorded.
      await expect(challengeFor('atelier-nord-microsoft-app-1')).resolves.toBe(false);
      await expect(challengeFor(null)).resolves.toBe(false);
    });

    it('rolls back the account, its event and the session it opened when the work fails', async () => {
      const unitOfWork = new SystemAccountsUnitOfWork(
        app.get(SystemTransactionRunner),
        app.get(OutboxWriter),
        app.get(OutboxRelay),
        app.get(JobProducer),
      );
      const openSession = app.get(OpenSession, { strict: false });
      const email = EmailAddress.of('rollback@ateliernord.fr');
      const sessionsBefore = await systemQuery<{ count: number }>(
        'select count(*)::int as count from sessions',
      );
      const signedUpBefore = await eventCount('user.signed-up.v1');

      await expect(
        unitOfWork.run(async (store) => {
          const user = await store.users.insert(User.register(email, 'Camille Martin', new Date()));
          await store.events.userSignedUp(user);
          await openSession.execute({
            userId: user.id,
            persistent: false,
            client,
            newDeviceNotice: null,
            authentication: 'password',
          });
          throw new Error('the work fails after its writes');
        }),
      ).rejects.toThrow('the work fails after its writes');

      const users = await migrator.query('select id from users where email = $1', [email.value]);
      const sessionsAfter = await systemQuery<{ count: number }>(
        'select count(*)::int as count from sessions',
      );
      expect(users.rows).toEqual([]);
      expect(sessionsAfter).toEqual(sessionsBefore);
      expect(await eventCount('user.signed-up.v1')).toBe(signedUpBefore);
    });
  });

  describe('the outbox', () => {
    it('publishes the events, the code on the restricted subject only', async () => {
      app.get(OutboxRelay).wake();
      await vi.waitFor(
        async () => {
          const pending = await systemQuery<{ count: number }>(
            `select count(*)::int as count from outbox_events where status <> 'sent'`,
          );
          expect(pending).toEqual([{ count: 0 }]);
        },
        { timeout: 15_000, interval: 250 },
      );

      const events = streamSubjects('EVENTS');
      const restricted = streamSubjects('EVENTS_RESTRICTED');

      expect(Object.keys(events).sort()).toEqual([
        'evt.session.opened-on-new-device.v1',
        'evt.session.revoked.v1',
        'evt.user.email-verified.v1',
        'evt.user.signed-up.v1',
      ]);
      expect(events['evt.user.signed-up.v1']).toBe(await eventCount('user.signed-up.v1'));
      expect(events['evt.session.opened-on-new-device.v1']).toBe(
        await eventCount('session.opened-on-new-device.v1'),
      );
      expect(Object.keys(restricted)).toEqual(['restricted.one-time-code.issued.v1']);
      expect(restricted['restricted.one-time-code.issued.v1']).toBe(
        await eventCount('one-time-code.issued.v1'),
      );
    });
  });

  describe('the logs', () => {
    it('never hold a password, a code, a token or the pepper', () => {
      expect(logLines.length).toBeGreaterThan(50);
      expect(secrets.length).toBeGreaterThan(10);
      const leaks = logLines.filter((line) => secrets.some((secret) => line.includes(secret)));

      expect(leaks).toEqual([]);
    });
  });
});
