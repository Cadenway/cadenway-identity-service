import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  userSignInProviderLinkedV1Schema,
  userSignInProviderUnlinkedV1Schema,
} from '@cadenway/contracts/events/identity-service';
import type { SearchMembership } from '@cadenway/contracts/types/internal/organization-service';
import {
  CompleteOAuthSignInInternalResponse,
  FinishFederatedSignInInternalResponse,
  FinishSignInProviderLinkInternalResponse,
  ListEnabledSignInProvidersInternalResponse,
  ListLinkedSignInProvidersInternalResponse,
  StartSignInProviderLinkInternalResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import { createApplication, InternalTokenSigner, loadConfig } from '@cadenway/nest-common';
import type {
  Ed25519PrivateJwk,
  Ed25519PublicJwk,
  InternalTokenClaims,
} from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { delay, http, HttpResponse, passthrough } from 'msw';
import { setupServer } from 'msw/node';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { appConfigSchema } from '../src/config/app-config.js';
import { configurePrivateHttpPolicies } from '../src/infrastructure/private-http-policies.js';
import { Argon2PasswordHasher } from '../src/modules/accounts/infrastructure/adapters/security/argon2-password-hasher.adapter.js';
import {
  callbackUrl,
  connection as samlFixtureConnection,
  createTestIdp,
  serviceProvider,
} from './support/federated-saml.fixture.js';
import { startOrganizationMembershipAuthority } from './support/organization-membership.fixture.js';

// The sign-in providers of an account (tag `sign-in-providers` of the internal contract): the
// configured providers, the link flow of intent `link` through the shared GitHub callback, its
// finish, the list, the removal with the last-method rule and its live SAML membership check, and
// the two security events, through HTTP as the API gateway calls them, on the service as main.ts
// assembles it, against a disposable PostgreSQL and NATS started from compose.dev.yaml (see
// service-wiring.int-spec.ts). GitHub answers from MSW; organization-service from a loopback
// fixture whose answers each scenario sets.

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the other suites and from any developer stack. */
const project = `cadenway-identity-service-providers-test-${String(process.pid)}`;

/** A pepper for the run only. */
const pepper = 'integration-test-password-pepper-sign-in-providers';

/** The password of the accounts of the run. */
const password = 'atelier-nord-sprint-14';

/** The origin of the API gateway, which owns the provider callback. */
const gatewayOrigin = 'https://api.example.test';

/** Firefox on Windows, the browser of the contract's examples. */
const client = {
  ipAddress: '192.0.2.14',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0',
} as const;

/** The SAML connection of Atelier Nord, configured for the run. */
const samlConnection = { ...samlFixtureConnection, organizationId: randomUUID() };

/** Every secret the run handled, none of which may reach a log line. */
const secrets: string[] = [password, pepper];

/** Every log line the application wrote. */
const logLines: string[] = [];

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

/** A signed-in person: the account and the session of its password sign-in. */
interface SignedIn {
  readonly userId: string;
  readonly email: string;
  readonly sessionId: string;
}

describe('identity-service sign-in providers', () => {
  const apiGateway = keyPair('test-api-gateway');
  const hasher = new Argon2PasswordHasher(pepper);
  const samlIdp = createTestIdp();
  /** The GitHub account the next callback proves. */
  let githubUser: { id: number; login: string } = { id: 734000, login: 'cmartin' };
  /** Whether GitHub's token endpoint never answers. */
  let githubStalls = false;
  /** Runs before GitHub answers a code exchange, once the callback has claimed its flow. */
  let beforeGithubToken: (() => Promise<void>) | undefined;
  const github = setupServer(
    http.all(/^http:\/\/127\.0\.0\.1:\d+\//u, () => passthrough()),
    http.post('https://github.com/login/oauth/access_token', async () => {
      if (githubStalls) await delay('infinite');
      await beforeGithubToken?.();
      return HttpResponse.json({ access_token: 'synthetic-github-token', token_type: 'bearer' });
    }),
    http.get('https://api.github.com/user', () => HttpResponse.json(githubUser)),
  );
  /** How organization-service answers the next membership reads. */
  let membership: 'member' | 'absent' | 'unavailable' | 'removed-after-check' = 'member';
  /** The membership organization-service holds for each account in Atelier Nord. */
  const liveMembers = new Map<string, string>();
  let app: NestExpressApplication;
  let gateway: InternalTokenSigner;
  let migrator: pg.Pool;
  let membershipAuthority:
    Awaited<ReturnType<typeof startOrganizationMembershipAuthority>> | undefined;
  let passwordHash = '';
  let accounts = 0;

  const anonymous: InternalTokenClaims = {
    actor: { type: 'anonymous', id: null },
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
   * Sends a request to the service with an internal token of the API gateway.
   *
   * @param method - HTTP method.
   * @param path - Path of the route.
   * @param claims - Claims of the internal token.
   * @param body - Body of the request, if any.
   * @returns The response.
   */
  async function call(
    method: 'get' | 'post' | 'delete',
    path: string,
    claims: InternalTokenClaims,
    body?: object,
  ): Promise<Response> {
    const signed = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await gateway.sign('identity-service', claims)}`);
    return body === undefined ? signed : signed.send(body);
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
   * Stores a verified account with the password of the run and signs it in, which leaves its
   * session with a recent authentication.
   *
   * @param name - Its first name, for a unique address.
   * @returns The signed-in person.
   */
  async function signedIn(name: string): Promise<SignedIn> {
    accounts += 1;
    const email = `${name.toLowerCase()}.${String(accounts)}@ateliernord.fr`;
    const rows = await migrator.query<{ id: string }>(
      `insert into users (email, name, email_verified_at, version)
       values ($1, $2, now(), 2) returning id`,
      [email, `${name} Martin`],
    );
    const userId = rows.rows[0]?.id ?? '';
    await migrator.query(
      'insert into password_credentials (user_id, password_hash) values ($1, $2)',
      [userId, passwordHash],
    );
    const response = await call('post', '/internal/v1/auth/sign-in', anonymous, {
      email,
      password,
      client,
    });
    expect(response.status).toBe(200);
    const body = response.body as { token: string; session: { id: string } };
    secrets.push(body.token);
    return { userId, email, sessionId: body.session.id };
  }

  /**
   * Runs the provider part of a flow: the redirect, then the callback the gateway relays.
   *
   * @param started - The answer of a start.
   * @param response - What the provider answered.
   * @returns The callback answer.
   */
  async function callback(
    started: { authorizationUrl: string; browserBinding: string },
    response: 'authorized' | 'denied' = 'authorized',
  ): Promise<Response> {
    const state = new URL(started.authorizationUrl).searchParams.get('state') ?? '';
    secrets.push(state, started.browserBinding);
    return call('post', '/internal/v1/auth/sign-in/federated/oauth/callback', anonymous, {
      provider: 'github',
      state,
      browserBinding: started.browserBinding,
      response:
        response === 'authorized'
          ? { outcome: 'authorized', code: randomBytes(16).toString('base64url') }
          : { outcome: 'denied', error: 'access_denied' },
    });
  }

  /**
   * Starts a link of GitHub for a person and returns the receipt of its callback.
   *
   * @param person - The person.
   * @param response - What GitHub answered.
   * @returns The receipt of intent `link`.
   */
  async function linkReceipt(
    person: SignedIn,
    response: 'authorized' | 'denied' = 'authorized',
  ): Promise<string> {
    const start = await call(
      'post',
      `/internal/v1/users/${person.userId}/sign-in-providers/linking`,
      user(person.userId),
      { sessionId: person.sessionId, provider: 'github' },
    );
    expect(start.status).toBe(200);
    expect(start.headers['cache-control']).toBe('private, no-store');
    const started = StartSignInProviderLinkInternalResponse.parse(start.body);
    const redirect = new URL(started.authorizationUrl);
    expect(redirect.searchParams.get('redirect_uri')).toBe(
      `${gatewayOrigin}/v1/auth/sign-in/federated/providers/github/callback`,
    );
    const completed = await callback(started, response);
    expect(completed.status).toBe(200);
    const receipt = CompleteOAuthSignInInternalResponse.parse(completed.body);
    expect(receipt.intent).toBe('link');
    secrets.push(receipt.receipt);
    return receipt.receipt;
  }

  /**
   * Finishes a link.
   *
   * @param person - The person.
   * @param receipt - The receipt of the callback.
   * @returns The response.
   */
  async function finishLink(person: SignedIn, receipt: string): Promise<Response> {
    return call(
      'post',
      `/internal/v1/users/${person.userId}/sign-in-providers/linking/finish`,
      user(person.userId),
      { sessionId: person.sessionId, receipt, client },
    );
  }

  /**
   * Removes a link.
   *
   * @param person - The person.
   * @returns The response.
   */
  async function unlink(person: SignedIn): Promise<Response> {
    return call(
      'post',
      `/internal/v1/users/${person.userId}/sign-in-providers/github/unlink`,
      user(person.userId),
      { sessionId: person.sessionId, client },
    );
  }

  /**
   * Reads the payloads of the outbox rows of an event of an account, oldest first.
   *
   * @param name - The event.
   * @param userId - The account.
   * @returns The payloads.
   */
  async function events(name: string, userId: string): Promise<Record<string, unknown>[]> {
    const rows = await systemQuery<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events where event_name = $1 and payload->>'userId' = $2
        order by created_at, id`,
      [name, userId],
    );
    return rows.map(({ payload }) => payload);
  }

  /**
   * Reads the account version.
   *
   * @param userId - The account.
   * @returns Its version.
   */
  async function version(userId: string): Promise<number | undefined> {
    const [row] = await systemQuery<{ version: number }>(
      'select version from users where id = $1',
      [userId],
    );
    return row?.version;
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
    passwordHash = await hasher.hash(password);

    vi.stubEnv('PORT', '3010');
    vi.stubEnv('LOG_PRETTY', 'false');
    vi.stubEnv('LOG_LEVEL', 'debug');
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
    vi.stubEnv('PASSWORD_PEPPER', pepper);
    vi.stubEnv('WEBAUTHN_RP_ID', 'app.cadenway.localhost');
    vi.stubEnv('WEBAUTHN_ORIGINS', 'http://app.cadenway.localhost');
    const clientSecret = randomBytes(32).toString('base64url');
    const stateKey = randomBytes(32).toString('base64url');
    secrets.push(clientSecret, stateKey);
    vi.stubEnv(
      'SOCIAL_SIGN_IN_CONFIG',
      JSON.stringify({
        gatewayOrigin,
        activeKeyVersion: 'k1',
        stateKeys: { k1: stateKey },
        providers: { github: { clientId: 'atelier-nord-github-app', clientSecret } },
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
          entryPoint: 'https://idp.example.test/atelier-nord/sso',
          idpCertificate: samlIdp.certificate,
          serviceProviderEntityId: serviceProvider,
          assertionConsumerUrl: callbackUrl,
        },
      ]),
    );
    membershipAuthority = await startOrganizationMembershipAuthority(
      async (organizationId, userId): Promise<SearchMembership | null> => {
        if (membership === 'unavailable') {
          throw new Error('organization-service is unavailable');
        }
        const memberId = liveMembers.get(userId);
        if (
          membership === 'absent' ||
          organizationId !== samlConnection.organizationId ||
          memberId === undefined
        ) {
          return null;
        }
        if (membership === 'removed-after-check') {
          // The member leaves between this answer and the transaction of the removal.
          await systemQuery('update memberships set removed_at = now() where id = $1', [memberId]);
        }
        return { memberId, role: 'member', version: 1 };
      },
    );
    vi.stubEnv('ORGANIZATION_SERVICE_URL', membershipAuthority.origin);
    vi.stubEnv('IDENTITY_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK', membershipAuthority.privateJwk);
    const config = loadConfig(appConfigSchema);
    // The GitHub adapter captures fetch as it is built: it delegates to the fetch MSW patches.
    const nativeFetch = globalThis.fetch;
    const membershipEndpoint = `${membershipAuthority.origin}/internal/v1/search-membership`;
    const fetchForFixture: typeof fetch = (...input) => {
      if (input[0] === membershipEndpoint) {
        return nativeFetch(...input);
      }
      return globalThis.fetch(...input);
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
    github.listen({ onUnhandledFrame: 'error' });
    gateway = await InternalTokenSigner.create({
      issuer: 'api-gateway',
      privateJwk: apiGateway.privateJwk,
    });
  });

  afterAll(async () => {
    try {
      github.close();
      await app.close();
      await migrator.end();
    } finally {
      await membershipAuthority?.close();
      vi.unstubAllEnvs();
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('lists the configured providers only', async () => {
    const response = await call('get', '/internal/v1/auth/sign-in-providers', anonymous);
    expect(response.status).toBe(200);
    expect(ListEnabledSignInProvidersInternalResponse.parse(response.body)).toEqual({
      providers: [{ provider: 'github' }],
    });
  });

  it('links GitHub to the account, lists it and emits its event, the addresses differing', async () => {
    githubUser = { id: 734001, login: 'cmartin' };
    const camille = await signedIn('Camille');
    const before = await version(camille.userId);
    const finished = await finishLink(camille, await linkReceipt(camille));
    expect(finished.status).toBe(201);
    expect(finished.headers.location).toBe(
      `/internal/v1/users/${camille.userId}/sign-in-providers/github`,
    );
    expect(FinishSignInProviderLinkInternalResponse.parse(finished.body)).toMatchObject({
      provider: 'github',
      accountLabel: '@cmartin',
      enabled: true,
      lastUsedAt: null,
    });
    const listed = await call(
      'get',
      `/internal/v1/users/${camille.userId}/sign-in-providers`,
      user(camille.userId),
    );
    expect(listed.status).toBe(200);
    expect(ListLinkedSignInProvidersInternalResponse.parse(listed.body)).toMatchObject({
      items: [{ provider: 'github', accountLabel: '@cmartin', enabled: true, lastUsedAt: null }],
      hasPassword: true,
    });
    expect(await version(camille.userId)).toBe((before ?? 0) + 1);
    // The link records the application it was made through (migration 0017).
    expect(
      await systemQuery('select client_id from federated_account_links where user_id = $1', [
        camille.userId,
      ]),
    ).toEqual([{ client_id: 'atelier-nord-github-app' }]);
    const [linked] = await events('user.sign-in-provider-linked.v1', camille.userId);
    expect(userSignInProviderLinkedV1Schema.parse(linked)).toMatchObject({
      organizationId: null,
      actor: { type: 'user', id: camille.userId },
      version: (before ?? 0) + 1,
      provider: 'github',
      accountLabel: '@cmartin',
      recipient: { email: camille.email },
      client: { ipAddress: client.ipAddress, device: { browser: 'Firefox' } },
    });
    expect(JSON.stringify(linked)).not.toContain('734001');
  });

  it('refuses an identity linked to another account, never merging, and a second link', async () => {
    githubUser = { id: 734002, login: 'ines' };
    const ines = await signedIn('Ines');
    expect((await finishLink(ines, await linkReceipt(ines))).status).toBe(201);
    const camille = await signedIn('Camille');
    const elsewhere = await finishLink(camille, await linkReceipt(camille));
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body).toMatchObject({
      code: 'auth.provider-account-linked-elsewhere',
      details: { provider: 'github' },
    });
    expect(JSON.stringify(elsewhere.body)).not.toContain(ines.userId);
    const again = await call(
      'post',
      `/internal/v1/users/${ines.userId}/sign-in-providers/linking`,
      user(ines.userId),
      { sessionId: ines.sessionId, provider: 'github' },
    );
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({
      code: 'auth.provider-already-linked',
      details: { provider: 'github' },
    });
  });

  it('reports a cancelled link and refuses a provider that is not configured', async () => {
    const camille = await signedIn('Camille');
    const receipt = await linkReceipt(camille, 'denied');
    const cancelled = await finishLink(camille, receipt);
    expect(cancelled.status).toBe(422);
    expect(cancelled.body).toMatchObject({
      code: 'auth.provider-link-cancelled',
      details: { provider: 'github' },
    });
    const replay = await finishLink(camille, receipt);
    expect(replay.status).toBe(422);
    expect(replay.body).toMatchObject({ code: 'auth.provider-link-expired' });
    const google = await call(
      'post',
      `/internal/v1/users/${camille.userId}/sign-in-providers/linking`,
      user(camille.userId),
      { sessionId: camille.sessionId, provider: 'google' },
    );
    expect(google.status).toBe(409);
    expect(google.body).toMatchObject({
      code: 'auth.provider-not-enabled',
      details: { provider: 'google' },
    });
  });

  it('refuses a link receipt at the sign-in finish, then signs in through the link and records it', async () => {
    githubUser = { id: 734003, login: 'theo' };
    const theo = await signedIn('Theo');
    const receipt = await linkReceipt(theo);
    const wrongFinish = await call(
      'post',
      '/internal/v1/auth/sign-in/federated/finish',
      anonymous,
      {
        receipt,
        client,
      },
    );
    expect(wrongFinish.status).toBe(422);
    expect(wrongFinish.body).toMatchObject({ code: 'auth.federated-sign-in-refused' });
    expect((await finishLink(theo, receipt)).status).toBe(201);

    /** Signs in through GitHub and returns the session it opened. */
    const socialSignIn = async (): Promise<{ id: string }> => {
      const start = await call('post', '/internal/v1/auth/sign-in/federated/start', anonymous, {
        provider: 'github',
      });
      expect(start.status).toBe(200);
      const signInCallback = await callback(
        start.body as { authorizationUrl: string; browserBinding: string },
      );
      expect(signInCallback.status).toBe(200);
      const signInReceipt = CompleteOAuthSignInInternalResponse.parse(signInCallback.body);
      expect(signInCallback.body).not.toHaveProperty('intent');
      secrets.push(signInReceipt.receipt);
      const session = await call('post', '/internal/v1/auth/sign-in/federated/finish', anonymous, {
        receipt: signInReceipt.receipt,
        client,
      });
      expect(session.status).toBe(200);
      const issued = FinishFederatedSignInInternalResponse.parse(session.body);
      secrets.push(issued.token);
      expect(issued.user.id).toBe(theo.userId);
      return issued.session;
    };
    const listed = async () =>
      ListLinkedSignInProvidersInternalResponse.parse(
        (
          await call(
            'get',
            `/internal/v1/users/${theo.userId}/sign-in-providers`,
            user(theo.userId),
          )
        ).body,
      ).items;

    githubUser = { id: 734003, login: 'theo-renamed' };
    await socialSignIn();
    expect(await listed()).toMatchObject([{ accountLabel: '@theo-renamed' }]);
    expect((await listed())[0]?.lastUsedAt).not.toBeNull();

    // A verified response without a usable login clears the label.
    githubUser = { id: 734003, login: '-not-a-login-' };
    const socialSession = await socialSignIn();
    expect(await listed()).toMatchObject([{ accountLabel: null }]);

    // The social sign-in that opened the session counts as its recent authentication.
    const removed = await unlink({ ...theo, sessionId: socialSession.id });
    expect(removed.status).toBe(204);
  });

  it('commits no link once the session that started it is revoked', async () => {
    githubUser = { id: 734006, login: 'nina' };
    const nina = await signedIn('Nina');
    const receipt = await linkReceipt(nina);
    const revoked = await call(
      'delete',
      `/internal/v1/sessions/${nina.sessionId}`,
      user(nina.userId),
    );
    expect(revoked.status).toBe(204);
    const finished = await finishLink(nina, receipt);
    expect(finished.status).toBe(404);
    expect(finished.body).toMatchObject({ code: 'session.not-found' });
    expect(
      await systemQuery(`select 1 from federated_account_links where subject = '734006'`),
    ).toEqual([]);
    expect(
      await systemQuery(
        `select state->'phase'->'continuation'->>'redeemedAtMs' as redeemed
           from federated_sign_in_flows where state->'link'->>'userId' = $1`,
        [nina.userId],
      ),
    ).toEqual([{ redeemed: null }]);
  });

  it('refuses to remove the last sign-in method and removes a link that another method backs', async () => {
    githubUser = { id: 734004, login: 'lea' };
    const lea = await signedIn('Lea');
    expect((await finishLink(lea, await linkReceipt(lea))).status).toBe(201);
    await systemQuery('delete from password_credentials where user_id = $1', [lea.userId]);
    const last = await unlink(lea);
    expect(last.status).toBe(409);
    expect(last.body).toMatchObject({
      code: 'auth.last-sign-in-method',
      details: { provider: 'github' },
    });
    await migrator.query(
      'insert into password_credentials (user_id, password_hash) values ($1, $2)',
      [lea.userId, passwordHash],
    );
    const before = await version(lea.userId);
    const removed = await unlink(lea);
    expect(removed.status).toBe(204);
    expect(await version(lea.userId)).toBe((before ?? 0) + 1);
    const [unlinked] = await events('user.sign-in-provider-unlinked.v1', lea.userId);
    expect(userSignInProviderUnlinkedV1Schema.parse(unlinked)).toMatchObject({
      version: (before ?? 0) + 1,
      provider: 'github',
      accountLabel: '@lea',
    });
    const missing = await unlink(lea);
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: 'sign-in-provider.not-found' });

    /** The rows of the GitHub identity, as the release before linking looks it up. */
    const identityRows = (): Promise<{ user_id: string; status: string }[]> =>
      systemQuery(
        `select user_id, status from federated_account_links
          where provider = 'github' and subject = '734004'`,
      );
    const sameAccount = await finishLink(lea, await linkReceipt(lea));
    expect(sameAccount.status).toBe(201);
    expect(await identityRows()).toEqual([{ user_id: lea.userId, status: 'active' }]);
    expect((await unlink(lea)).status).toBe(204);

    const camille = await signedIn('Camille');
    const relinked = await finishLink(camille, await linkReceipt(camille));
    expect(relinked.status).toBe(201);
    expect(relinked.body).toMatchObject({ provider: 'github', accountLabel: '@lea' });
    expect(await identityRows()).toEqual([{ user_id: camille.userId, status: 'active' }]);
  });

  it('checks a SAML link with organization-service and fails closed when it cannot', async () => {
    githubUser = { id: 734005, login: 'sami' };
    const sami = await signedIn('Sami');
    expect((await finishLink(sami, await linkReceipt(sami))).status).toBe(201);
    await systemQuery('delete from password_credentials where user_id = $1', [sami.userId]);
    await systemQuery(
      `insert into saml_account_links
         (user_id, organization_id, connection_id, issuer, subject, identity_hash, status)
       values ($1, $2, $3, $4, $5, $6, 'active')`,
      [
        sami.userId,
        samlConnection.organizationId,
        samlConnection.connectionId,
        samlConnection.issuer,
        `Employee.${sami.userId}`,
        createHash('sha256').update(sami.userId).digest('hex'),
      ],
    );
    /** Stores the membership in the local copy and in organization-service. */
    const join = async (): Promise<string> => {
      const memberId = randomUUID();
      await systemQuery(
        `insert into memberships (id, organization_id, user_id, role, version)
         values ($1, $2, $3, 'member', 1)`,
        [memberId, samlConnection.organizationId, sami.userId],
      );
      liveMembers.set(sami.userId, memberId);
      return memberId;
    };
    const firstMemberId = await join();
    const linkStatus = async (): Promise<string[]> =>
      (
        await systemQuery<{ status: string }>(
          `select status from federated_account_links where user_id = $1 and provider = 'github'`,
          [sami.userId],
        )
      ).map(({ status }) => status);
    try {
      membership = 'unavailable';
      const unavailable = await unlink(sami);
      expect(unavailable.status).toBe(503);
      expect(unavailable.body).toMatchObject({ code: 'organization.unavailable' });
      membership = 'absent';
      const absent = await unlink(sami);
      expect(absent.status).toBe(409);
      expect(absent.body).toMatchObject({ code: 'auth.last-sign-in-method' });

      membership = 'removed-after-check';
      const removedMeanwhile = await unlink(sami);
      expect(removedMeanwhile.status).toBe(409);
      expect(removedMeanwhile.body).toMatchObject({
        code: 'auth.last-sign-in-method',
        details: { provider: 'github' },
      });
      expect(
        await systemQuery(
          'select removed_at is not null as removed from memberships where id = $1',
          [firstMemberId],
        ),
      ).toEqual([{ removed: true }]);
      expect(await linkStatus()).toEqual(['active']);
      expect(await events('user.sign-in-provider-unlinked.v1', sami.userId)).toEqual([]);

      await join();
      membership = 'member';
      expect((await unlink(sami)).status).toBe(204);
      expect(await linkStatus()).toEqual(['revoked']);
    } finally {
      membership = 'member';
    }
  });

  it('ignores an organization the token carries on the account routes and keeps their checks', async () => {
    const camille = await signedIn('Camille');
    const ines = await signedIn('Ines');
    const inOrganization: InternalTokenClaims = {
      actor: { type: 'user', id: camille.userId },
      organizationId: samlConnection.organizationId,
      role: 'member',
    };
    const base = `/internal/v1/users/${camille.userId}/sign-in-providers`;

    const listed = await call('get', base, inOrganization);
    expect(listed.status).toBe(200);
    expect(ListLinkedSignInProvidersInternalResponse.parse(listed.body)).toEqual({
      items: [],
      hasPassword: true,
    });
    const started = await call('post', `${base}/linking`, inOrganization, {
      sessionId: camille.sessionId,
      provider: 'github',
    });
    expect(started.status).toBe(200);
    secrets.push(StartSignInProviderLinkInternalResponse.parse(started.body).browserBinding);
    const expired = await call('post', `${base}/linking/finish`, inOrganization, {
      sessionId: camille.sessionId,
      receipt: randomBytes(32).toString('base64url'),
      client,
    });
    expect(expired.status).toBe(422);
    expect(expired.body).toMatchObject({ code: 'auth.provider-link-expired' });
    const missing = await call('post', `${base}/github/unlink`, inOrganization, {
      sessionId: camille.sessionId,
      client,
    });
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: 'sign-in-provider.not-found' });

    // The actor, its account and its session are still checked.
    const otherSession = await call('post', `${base}/linking`, inOrganization, {
      sessionId: ines.sessionId,
      provider: 'github',
    });
    expect(otherSession.status).toBe(404);
    expect(otherSession.body).toMatchObject({ code: 'session.not-found' });
    const otherAccount = await call(
      'get',
      `/internal/v1/users/${ines.userId}/sign-in-providers`,
      inOrganization,
    );
    expect(otherAccount.status).toBe(404);
    expect(otherAccount.body).toMatchObject({ code: 'user.not-found' });
  });

  it('records a stalled provider on the link receipt before the gateway deadline ends', async () => {
    const lina = await signedIn('Lina');
    const start = await call(
      'post',
      `/internal/v1/users/${lina.userId}/sign-in-providers/linking`,
      user(lina.userId),
      { sessionId: lina.sessionId, provider: 'github' },
    );
    expect(start.status).toBe(200);
    const started = StartSignInProviderLinkInternalResponse.parse(start.body);
    const state = new URL(started.authorizationUrl).searchParams.get('state') ?? '';
    secrets.push(state, started.browserBinding);
    githubStalls = true;
    try {
      // The gateway forwards what is left of its 2-second call deadline. The answer must come
      // within it, well before the adapter's own 5-second timeout would have ended the exchange:
      // a deadline that stopped reaching the provider would make this answer late.
      const sentAt = performance.now();
      const completed = await request(app.getHttpServer())
        .post('/internal/v1/auth/sign-in/federated/oauth/callback')
        .set('Authorization', `Bearer ${await gateway.sign('identity-service', anonymous)}`)
        .set('X-Request-Timeout-Ms', '1500')
        .send({
          provider: 'github',
          state,
          browserBinding: started.browserBinding,
          response: { outcome: 'authorized', code: randomBytes(16).toString('base64url') },
        });
      const elapsedMs = performance.now() - sentAt;
      expect(completed.status).toBe(200);
      // 1 000 ms for the provider, then the receipt: 3 500 ms leaves CI headroom below 5 000 ms.
      expect(elapsedMs).toBeLessThan(3_500);
      const receipt = CompleteOAuthSignInInternalResponse.parse(completed.body);
      expect(receipt.intent).toBe('link');
      secrets.push(receipt.receipt);
      const failed = await finishLink(lina, receipt.receipt);
      expect(failed.status).toBe(422);
      expect(failed.body).toMatchObject({
        code: 'auth.provider-link-failed',
        details: { provider: 'github' },
      });
    } finally {
      githubStalls = false;
    }
  });

  it('answers a callback retried after the gateway gave up on its receipt with a new receipt', async () => {
    githubUser = { id: 734008, login: 'yann' };
    const yann = await signedIn('Yann');
    const start = await call(
      'post',
      `/internal/v1/users/${yann.userId}/sign-in-providers/linking`,
      user(yann.userId),
      { sessionId: yann.sessionId, provider: 'github' },
    );
    expect(start.status).toBe(200);
    const started = StartSignInProviderLinkInternalResponse.parse(start.body);
    const state = new URL(started.authorizationUrl).searchParams.get('state') ?? '';
    secrets.push(state, started.browserBinding);
    const body = {
      provider: 'github',
      state,
      browserBinding: started.browserBinding,
      response: { outcome: 'authorized', code: randomBytes(16).toString('base64url') },
    };
    /** The receipt digest stored on the flow of the link. */
    const storedReceipt = async (): Promise<string | null | undefined> =>
      (
        await systemQuery<{ receipt_hash: string | null }>(
          `select receipt_hash from federated_sign_in_flows where state->'link'->>'userId' = $1`,
          [yann.userId],
        )
      )[0]?.receipt_hash;

    // The flow is held once claimed, so the receipt commits after the gateway gave up.
    const holder = await migrator.connect();
    let held = false;
    beforeGithubToken = async () => {
      await holder.query('begin');
      await holder.query(
        `select 1 from federated_sign_in_flows where state->'link'->>'userId' = $1 for update`,
        [yann.userId],
      );
      held = true;
    };
    try {
      const lost = request(app.getHttpServer())
        .post('/internal/v1/auth/sign-in/federated/oauth/callback')
        .set('Authorization', `Bearer ${await gateway.sign('identity-service', anonymous)}`)
        .set('X-Request-Timeout-Ms', '8000')
        .timeout(1_000)
        .send(body);
      await expect(lost).rejects.toThrow();
      expect(held).toBe(true);
      await holder.query('commit');
    } finally {
      beforeGithubToken = undefined;
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }
    await vi.waitFor(async () => {
      expect(await storedReceipt()).toMatch(/^[0-9a-f]{64}$/u);
    });
    const firstHash = await storedReceipt();

    const retried = await call(
      'post',
      '/internal/v1/auth/sign-in/federated/oauth/callback',
      anonymous,
      body,
    );
    expect(retried.status).toBe(200);
    const receipt = CompleteOAuthSignInInternalResponse.parse(retried.body);
    expect(receipt.intent).toBe('link');
    secrets.push(receipt.receipt);
    expect(await storedReceipt()).not.toBe(firstHash);
    const linked = await finishLink(yann, receipt.receipt);
    expect(linked.status).toBe(201);
    expect(linked.body).toMatchObject({ provider: 'github', accountLabel: '@yann' });
    // Redeemed, the receipt is not replaced again.
    const again = await call(
      'post',
      '/internal/v1/auth/sign-in/federated/oauth/callback',
      anonymous,
      body,
    );
    expect(again.status).toBe(422);
  });

  it('bounds the wait of a receipt for its flow by the gateway deadline and writes nothing', async () => {
    const mia = await signedIn('Mia');
    const start = await call(
      'post',
      `/internal/v1/users/${mia.userId}/sign-in-providers/linking`,
      user(mia.userId),
      { sessionId: mia.sessionId, provider: 'github' },
    );
    expect(start.status).toBe(200);
    const started = StartSignInProviderLinkInternalResponse.parse(start.body);
    const state = new URL(started.authorizationUrl).searchParams.get('state') ?? '';
    secrets.push(state, started.browserBinding);
    const holder = await migrator.connect();
    beforeGithubToken = async () => {
      await holder.query('begin');
      await holder.query(
        `select 1 from federated_sign_in_flows where state->'link'->>'userId' = $1 for update`,
        [mia.userId],
      );
    };
    try {
      const sentAt = performance.now();
      const answer = await request(app.getHttpServer())
        .post('/internal/v1/auth/sign-in/federated/oauth/callback')
        .set('Authorization', `Bearer ${await gateway.sign('identity-service', anonymous)}`)
        .set('X-Request-Timeout-Ms', '1500')
        .send({
          provider: 'github',
          state,
          browserBinding: started.browserBinding,
          response: { outcome: 'authorized', code: randomBytes(16).toString('base64url') },
        });
      expect(answer.status).toBe(503);
      expect(answer.body).toMatchObject({ code: 'auth.federated-unavailable' });
      expect(performance.now() - sentAt).toBeLessThan(3_500);
    } finally {
      beforeGithubToken = undefined;
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }
    // The receipt was never written: the flow stays claimed, and nothing redeems.
    expect(
      await systemQuery(
        `select receipt_hash, state->'phase'->>'kind' as phase from federated_sign_in_flows
          where state->'link'->>'userId' = $1`,
        [mia.userId],
      ),
    ).toEqual([{ receipt_hash: null, phase: 'claimed' }]);
  });

  it('serializes a sign-in callback and a removal of its link on the account, without a deadlock', async () => {
    githubUser = { id: 734007, login: 'zoe' };
    const zoe = await signedIn('Zoe');
    expect((await finishLink(zoe, await linkReceipt(zoe))).status).toBe(201);
    const [linked] = await systemQuery<{ id: string }>(
      `select id from federated_account_links where subject = '734007'`,
    );
    const start = await call('post', '/internal/v1/auth/sign-in/federated/start', anonymous, {
      provider: 'github',
    });
    expect(start.status).toBe(200);

    /** Waits until this many statements wait for a lock. */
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

    // The account is held, so the removal queues on it first and the callback behind it.
    const holder = await migrator.connect();
    let removing: Promise<Response> | undefined;
    let signingIn: Promise<Response> | undefined;
    try {
      await holder.query('begin');
      await holder.query('select 1 from users where id = $1 for update', [zoe.userId]);
      removing = unlink(zoe);
      await waiters(1);
      signingIn = callback(start.body as { authorizationUrl: string; browserBinding: string });
      await waiters(2);
      // The waiting callback holds no lock on the link: it locks the account first.
      const probe = await holder.query(
        'select 1 from federated_account_links where id = $1 for update nowait',
        [linked?.id],
      );
      expect(probe.rowCount).toBe(1);
      await holder.query('commit');
    } finally {
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }
    const removed = await removing;
    const signedInAfter = await signingIn;
    expect(removed.status).toBe(204);
    // The removal committed first: the callback finds the link removed and opens nothing.
    expect(signedInAfter.status).toBe(422);
    expect(signedInAfter.body).toMatchObject({ code: 'auth.federated-sign-in-refused' });
    expect(
      await systemQuery(`select status from federated_account_links where subject = '734007'`),
    ).toEqual([{ status: 'revoked' }]);
  });

  it('writes no secret to the logs', () => {
    const logs = logLines.join('\n');
    for (const secret of secrets) {
      expect(logs).not.toContain(secret);
    }
  });
});
