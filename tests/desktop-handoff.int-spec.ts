import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import type { SearchMembership } from '@cadenway/contracts/types/internal/organization-service';
import {
  ApproveDesktopHandoffInternalResponse,
  CompleteSamlSignInInternalResponse,
  ConfirmAuthenticatorAppSetupInternalResponse,
  FinishDesktopHandoffSsoApprovalInternalResponse,
  IssueDesktopHandoffInternalResponse,
  ListUserSessionsInternalResponse,
  RedeemDesktopHandoffInternalResponse,
  StartAuthenticatorAppSetupInternalResponse,
  StartDesktopHandoffSsoApprovalInternalResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import { createApplication, InternalTokenSigner, loadConfig } from '@cadenway/nest-common';
import type {
  Ed25519PrivateJwk,
  Ed25519PublicJwk,
  InternalTokenClaims,
} from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { generate } from 'otplib';
import pg from 'pg';
import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { appConfigSchema } from '../src/config/app-config.js';
import { Argon2PasswordHasher } from '../src/modules/accounts/infrastructure/adapters/security/argon2-password-hasher.adapter.js';
import { PurgeExpiredFederation } from '../src/modules/accounts/application/use-cases/commands/federated-sign-in/purge-expired-federation/purge-expired-federation.use-case.js';
import { DrizzleFederatedAccountLinkRepository } from '../src/modules/accounts/infrastructure/persistence/drizzle/repositories/federated-sign-in/drizzle-federated-account-link.repository.js';
import { EraseUserSessions } from '../src/modules/sessions/public/session/erase-user-sessions.js';
import {
  callbackUrl,
  createTestIdp,
  connection as samlFixtureConnection,
  serviceProvider,
  signedPost,
} from './support/federated-saml.fixture.js';
import { startOrganizationMembershipAuthority } from './support/organization-membership.fixture.js';

// The desktop sign-in handoff ("Desktop sign-in handoff" and "Rollout of the handoff" of the
// internal contract): the approval by a proof, the issue of a code and its redemption for a session
// of the desktop window, through HTTP as the API gateway calls them, on the service as main.ts
// assembles it with the handoff epoch 7, against a disposable PostgreSQL and NATS started from
// compose.dev.yaml (see service-wiring.int-spec.ts). The races of the session revocation
// generation are run for real: a second connection holds the lock of the generation row while a
// route waits on it, then advances the generation or not before it lets the route go on.
// Instants are moved back in the rows, never waited for.

/** Compose file of the development dependencies. */
const composeFile: string = fileURLToPath(new URL('../compose.dev.yaml', import.meta.url));

/** Throwaway project name, distinct from the other suites and from any developer stack. */
const project = `cadenway-identity-service-handoff-test-${String(process.pid)}`;

/** A pepper for the run only. */
const pepper = 'integration-test-password-pepper-desktop-handoff';

/** The password of the accounts of the run. */
const password = 'atelier-nord-sprint-14';

/** The handoff epoch of the run. */
const epoch = 7;

/** Atelier Nord, the organization of the mockup. */
const atelierNord = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';

/** Firefox on Windows, the browser that signs in. */
/** The SAML connection of Atelier Nord. */
const samlConnection = { ...samlFixtureConnection, organizationId: atelierNord };

/** The internal SAML callback, which serves every SAML flow. */
const samlCallback = '/internal/v1/auth/sign-in/federated/saml/callback';

const firefox = {
  ipAddress: '192.0.2.14',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0',
} as const;

/** The window of the desktop application, as the contract's example. */
const desktop = {
  ipAddress: '86.247.12.30',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0 CadenwayDesktop/1.4.2',
} as const;

/** Every secret the run handled: passwords, codes, verifiers and tokens. */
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

/** A verifier of the desktop application and its `S256` challenge. */
interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

/**
 * Draws a verifier and its challenge, as the desktop application does (RFC 7636).
 *
 * @returns The pair.
 */
function pkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url');
  secrets.push(verifier);
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** A signed-in person: the account, the session and its token. */
interface SignedIn {
  readonly userId: string;
  readonly email: string;
  readonly sessionId: string;
  readonly token: string;
}

describe('identity-service desktop sign-in handoff', () => {
  const apiGateway = keyPair('test-api-gateway');
  const hasher = new Argon2PasswordHasher(pepper);
  const samlIdp = createTestIdp();
  const membershipProofs = new Map<string, SearchMembership | Error>();
  const findMembershipProof = vi.fn((organizationId: string, userId: string) => {
    const proof = membershipProofs.get(`${organizationId}/${userId}`);
    return proof instanceof Error ? Promise.reject(proof) : Promise.resolve(proof ?? null);
  });
  let app: NestExpressApplication;
  let organizationAuthority:
    Awaited<ReturnType<typeof startOrganizationMembershipAuthority>> | undefined;
  let gateway: InternalTokenSigner;
  let migrator: pg.Pool;
  let lockHolder: pg.Client;
  let passwordHash = '';
  let accounts = 0;

  /** The claims of the flows that run before a session exists. */
  const anonymous: InternalTokenClaims = {
    actor: { type: 'anonymous', id: null },
    organizationId: null,
  };

  /** The claims of the introspections: the gateway acting as itself. */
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
    const pending = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${await gateway.sign('identity-service', claims)}`);
    return body === undefined ? pending : pending.send(body);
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
   * Stores a verified account with the password of the run, as the migrator role.
   *
   * @param name - Its first name, for a unique address.
   * @returns Its id and address.
   */
  async function seedAccount(name: string): Promise<{ userId: string; email: string }> {
    accounts += 1;
    const email = `${name.toLowerCase()}.${String(accounts)}@ateliernord.fr`;
    const rows = await migrator.query<{ id: string }>(
      `insert into users (email, name, language, email_verified_at, version)
       values ($1, $2, 'fr', now(), 2) returning id`,
      [email, `${name} Martin`],
    );
    const userId = rows.rows[0]?.id ?? '';
    await migrator.query(
      'insert into password_credentials (user_id, password_hash) values ($1, $2)',
      [userId, passwordHash],
    );
    return { userId, email };
  }

  /**
   * Signs a stored account in with its password from Firefox.
   *
   * @param account - The account.
   * @returns The signed-in person.
   */
  async function signIn(account: {
    readonly userId: string;
    readonly email: string;
  }): Promise<SignedIn> {
    const response = await call('post', '/internal/v1/auth/sign-in', anonymous, {
      email: account.email,
      password,
      client: firefox,
    });
    expect(response.status).toBe(200);
    const body = response.body as { token: string; session: { id: string } };
    secrets.push(body.token);
    return { ...account, sessionId: body.session.id, token: body.token };
  }

  /**
   * Signs a new account in.
   *
   * @param name - Its first name.
   * @returns The signed-in person.
   */
  async function signedIn(name: string): Promise<SignedIn> {
    return signIn(await seedAccount(name));
  }

  /**
   * Introspects a session token.
   *
   * @param token - The token.
   * @returns Whether the session is active.
   */
  async function isActive(token: string): Promise<boolean> {
    const response = await call('post', '/internal/v1/tokens/introspect', system, { token });
    return (response.body as { active: boolean }).active;
  }

  /**
   * Approves a handoff in the session of a person.
   *
   * @param person - The person.
   * @param challenge - The challenge.
   * @param proof - The proof, the password by default.
   * @returns The response.
   */
  async function approve(
    person: SignedIn,
    challenge: string,
    proof: object = { password },
  ): Promise<Response> {
    return call(
      'post',
      `/internal/v1/sessions/${person.sessionId}/desktop-handoff-approvals`,
      user(person.userId),
      { codeChallenge: challenge, codeChallengeMethod: 'S256', ...proof },
    );
  }

  /**
   * Approves a handoff and returns the id of the approval.
   *
   * @param person - The person.
   * @param challenge - The challenge.
   * @returns The id.
   */
  async function approvalOf(person: SignedIn, challenge: string): Promise<string> {
    const response = await approve(person, challenge);
    expect(response.status).toBe(200);
    return ApproveDesktopHandoffInternalResponse.parse(response.body).approvalId;
  }

  /**
   * Issues a code from the session of a person.
   *
   * @param person - The person.
   * @param challenge - The challenge.
   * @param approvalId - The approval, if any.
   * @returns The response.
   */
  async function issue(
    person: SignedIn,
    challenge: string,
    approvalId?: string,
  ): Promise<Response> {
    const response = await call(
      'post',
      `/internal/v1/sessions/${person.sessionId}/desktop-handoffs`,
      user(person.userId),
      {
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        ...(approvalId === undefined ? {} : { approvalId }),
      },
    );
    const code = (response.body as { code?: unknown }).code;
    if (typeof code === 'string') {
      secrets.push(code);
    }
    return response;
  }

  /**
   * Approves and issues a code from the session of a person.
   *
   * @param person - The person.
   * @returns The code and the verifier of its challenge.
   */
  async function codeOf(person: SignedIn): Promise<{ code: string; verifier: string }> {
    const { verifier, challenge } = pkce();
    const response = await issue(person, challenge, await approvalOf(person, challenge));
    expect(response.status).toBe(200);
    return { code: IssueDesktopHandoffInternalResponse.parse(response.body).code, verifier };
  }

  /**
   * Redeems a code from the desktop window.
   *
   * @param code - The code.
   * @param verifier - The verifier.
   * @returns The response.
   */
  async function redeem(code: string, verifier: string): Promise<Response> {
    const response = await call(
      'post',
      '/internal/v1/auth/desktop-handoffs/redemption',
      anonymous,
      {
        code,
        codeVerifier: verifier,
        client: desktop,
      },
    );
    const token = (response.body as { token?: unknown }).token;
    if (typeof token === 'string') {
      secrets.push(token);
    }
    return response;
  }

  /**
   * Signs a new account in, then makes it an account of the company SSO only: its password goes,
   * a SAML link of Atelier Nord and its membership, held by Organization too, come.
   *
   * @param name - Its first name.
   * @returns The signed-in person and the subject of its link.
   */
  async function ssoSignedIn(name: string): Promise<SignedIn & { readonly subject: string }> {
    const person = await signedIn(name);
    const subject = `Employee.${randomUUID()}`;
    const memberId = randomUUID();
    await migrator.query('delete from password_credentials where user_id = $1', [person.userId]);
    await app.get<SystemTransactionRunner>(SystemTransactionRunner).run(async (scope) => {
      const link = await new DrizzleFederatedAccountLinkRepository(scope).insert(person.userId, {
        ...samlConnection,
        subject,
      });
      if (link === null) throw new Error('The SAML link was not stored.');
    });
    await systemQuery(
      `insert into memberships (id, organization_id, user_id, role, version)
       values ($1, $2, $3, 'member', 1)`,
      [memberId, atelierNord, person.userId],
    );
    membershipProofs.set(`${atelierNord}/${person.userId}`, {
      memberId,
      role: 'member',
      version: 1,
    });
    return { ...person, subject };
  }

  /**
   * Answers the SAML request of a redirect as the identity provider of Atelier Nord would, with a
   * fresh authentication of the subject.
   *
   * @param authorizationUrl - The redirect of the start.
   * @param browserBinding - The browser binding of the start.
   * @param subject - The asserted subject.
   * @returns The body of the internal SAML callback.
   */
  function answerSaml(
    authorizationUrl: string,
    browserBinding: string,
    subject: string,
  ): { browserBinding: string; relayState: string; samlResponse: string } {
    const redirect = new URL(authorizationUrl);
    const relayState = redirect.searchParams.get('RelayState');
    const samlRequest = redirect.searchParams.get('SAMLRequest');
    if (relayState === null || samlRequest === null) throw new Error('Expected SAML state.');
    const xml = inflateRawSync(Buffer.from(samlRequest, 'base64')).toString('utf8');
    expect(xml).toContain('ForceAuthn="true"');
    const requestId = /\bID="([^"]+)"/u.exec(xml)?.[1];
    if (requestId === undefined) throw new Error('Expected a SAML AuthnRequest ID.');
    const samlResponse = signedPost(samlIdp, {
      request: requestId,
      assertion: `_${randomUUID()}`,
      subject,
      authnInstant: new Date().toISOString(),
    });
    secrets.push(relayState, samlResponse);
    return { browserBinding, relayState, samlResponse };
  }

  /**
   * Starts the company SSO approval of a challenge in the session of a person.
   *
   * @param person - The person of the company SSO.
   * @param challenge - The challenge.
   * @param attemptSequence - The `attemptSequence` of the start, if any.
   * @returns The response.
   */
  async function startSsoApproval(
    person: SignedIn,
    challenge: string,
    attemptSequence?: number,
  ): Promise<Response> {
    return call(
      'post',
      `/internal/v1/sessions/${person.sessionId}/desktop-handoff-approvals/sso`,
      user(person.userId),
      {
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        ...(attemptSequence === undefined ? {} : { attemptSequence }),
      },
    );
  }

  /**
   * Runs the company SSO approval of a challenge up to its receipt: the start, the identity
   * provider and the SAML callback.
   *
   * @param person - The person of the company SSO.
   * @param challenge - The challenge.
   * @returns The receipt of `purpose: desktop-handoff-approval`.
   */
  async function ssoReceiptOf(
    person: SignedIn & { readonly subject: string },
    challenge: string,
  ): Promise<string> {
    const started = await startSsoApproval(person, challenge);
    expect(started.status).toBe(200);
    expect(started.headers['cache-control']).toBe('private, no-store');
    const flow = StartDesktopHandoffSsoApprovalInternalResponse.parse(started.body);
    secrets.push(flow.browserBinding);
    const callback = await call(
      'post',
      samlCallback,
      anonymous,
      answerSaml(flow.authorizationUrl, flow.browserBinding, person.subject),
    );
    expect(callback.status).toBe(200);
    const receipt = CompleteSamlSignInInternalResponse.parse(callback.body);
    expect(receipt.purpose).toBe('desktop-handoff-approval');
    secrets.push(receipt.receipt);
    return receipt.receipt;
  }

  /**
   * Finishes the company SSO approval of a session with a receipt.
   *
   * @param person - The person of the company SSO.
   * @param receipt - The receipt.
   * @returns The response.
   */
  async function finishSsoApproval(person: SignedIn, receipt: string): Promise<Response> {
    return call(
      'post',
      `/internal/v1/sessions/${person.sessionId}/desktop-handoff-approvals/sso/finish`,
      user(person.userId),
      { receipt },
    );
  }

  /**
   * Revokes the other sessions of a person, which advances the revocation generation.
   *
   * @param person - The person, from whose session.
   * @returns The response.
   */
  async function revokeOthers(person: SignedIn): Promise<Response> {
    return call(
      'post',
      `/internal/v1/sessions/${person.sessionId}/revoke-others`,
      user(person.userId),
    );
  }

  /**
   * The session revocation generation of an account, `null` without a row.
   *
   * @param userId - The account.
   * @returns The generation.
   */
  async function generationOf(userId: string): Promise<number | null> {
    const rows = await migrator.query<{ generation: string }>(
      'select generation from session_revocation_generations where user_id = $1',
      [userId],
    );
    const generation = rows.rows[0]?.generation;
    return generation === undefined ? null : Number(generation);
  }

  /**
   * Holds the lock of the generation row of an account on a connection of its own, as a
   * revocation in flight would, until `release`.
   *
   * @param userId - The account.
   * @returns `release`, which advances the generation first when asked, then commits.
   */
  async function holdGeneration(
    userId: string,
  ): Promise<{ release: (advance: boolean) => Promise<void> }> {
    await lockHolder.query('begin');
    await lockHolder.query(
      `insert into session_revocation_generations (user_id) values ($1)
       on conflict (user_id) do update set user_id = excluded.user_id`,
      [userId],
    );
    return {
      release: async (advance: boolean): Promise<void> => {
        if (advance) {
          await lockHolder.query(
            'update session_revocation_generations set generation = generation + 1 where user_id = $1',
            [userId],
          );
        }
        await lockHolder.query('commit');
      },
    };
  }

  /**
   * Waits until a statement of the service waits for a lock.
   */
  async function someoneWaits(): Promise<void> {
    await vi.waitFor(
      async () => {
        const waiting = await migrator.query<{ count: number }>(
          'select count(*)::int as count from pg_locks where not granted',
        );
        expect(waiting.rows[0]?.count ?? 0).toBeGreaterThan(0);
      },
      { timeout: 10_000, interval: 50 },
    );
  }

  /**
   * Turns two-step verification on for a signed-in person, from the session of the sign-in.
   *
   * @param person - The person.
   * @returns The secret of the app.
   */
  async function enroll(person: SignedIn): Promise<string> {
    const setup = await call(
      'post',
      `/internal/v1/users/${person.userId}/two-step-verification/authenticator-app/setup`,
      user(person.userId),
      { sessionId: person.sessionId },
    );
    expect(setup.status).toBe(200);
    const { secret, otpauthUri } = StartAuthenticatorAppSetupInternalResponse.parse(setup.body);
    secrets.push(secret, otpauthUri);
    const confirmed = await call(
      'post',
      `/internal/v1/users/${person.userId}/two-step-verification/authenticator-app/setup/confirmation`,
      user(person.userId),
      { sessionId: person.sessionId, code: await appCode(person.userId, secret), client: firefox },
    );
    expect(confirmed.status).toBe(200);
    secrets.push(
      ...(ConfirmAuthenticatorAppSetupInternalResponse.parse(confirmed.body).backupCodes?.codes ??
        []),
    );
    return secret;
  }

  /**
   * The code the authenticator app of an account shows now, its last accepted step cleared first.
   *
   * @param userId - The account.
   * @param secret - The secret of its app.
   * @returns The 6 digits.
   */
  async function appCode(userId: string, secret: string): Promise<string> {
    await systemQuery(
      'update two_step_verifications set last_accepted_time_step = null where user_id = $1',
      [userId],
    );
    const code = await generate({ secret, epoch: Math.floor(Date.now() / 1000) });
    secrets.push(code);
    return code;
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
    migrator = new pg.Pool({ connectionString: migratorUrl, max: 2 });
    lockHolder = new pg.Client({ connectionString: migratorUrl });
    await lockHolder.connect();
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
    vi.stubEnv('IDENTITY_DESKTOP_HANDOFF_EPOCH', String(epoch));
    vi.stubEnv('IDENTITY_SSO_REAUTHENTICATION_ENABLED', 'true');
    vi.stubEnv(
      'SAML_SIGN_IN_CONNECTIONS',
      JSON.stringify([
        {
          organizationId: samlConnection.organizationId,
          connectionId: samlConnection.connectionId,
          issuer: samlConnection.issuer,
          verifiedDomains: ['sso.atelier.example.test'],
          entryPoint: 'https://idp.example.test/atelier-nord/sso',
          idpCertificate: samlIdp.certificate,
          serviceProviderEntityId: serviceProvider,
          assertionConsumerUrl: callbackUrl,
        },
      ]),
    );
    organizationAuthority = await startOrganizationMembershipAuthority(findMembershipProof);
    vi.stubEnv('ORGANIZATION_SERVICE_URL', organizationAuthority.origin);
    vi.stubEnv('IDENTITY_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK', organizationAuthority.privateJwk);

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
      logDestination: {
        write: (line: string): void => {
          logLines.push(line);
        },
      },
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
      await lockHolder.end();
      await migrator.end();
    } finally {
      try {
        await organizationAuthority?.close();
      } finally {
        vi.unstubAllEnvs();
        compose('down', '--volumes', '--remove-orphans');
      }
    }
  });

  describe('the handoff from end to end', () => {
    it('approves with the password, issues a code and opens a persistent desktop session', async () => {
      const camille = await signedIn('Camille');
      const memberId = randomUUID();
      await systemQuery(
        `insert into memberships (id, organization_id, user_id, role, version)
         values ($1, $2, $3, 'member', 1)`,
        [memberId, atelierNord, camille.userId],
      );
      await systemQuery('update sessions set organization_id = $2, member_id = $3 where id = $1', [
        camille.sessionId,
        atelierNord,
        memberId,
      ]);
      const { verifier, challenge } = pkce();
      const before = Date.now();

      const approved = await approve(camille, challenge);
      expect(approved.status).toBe(200);
      expect(approved.headers['cache-control']).toBe('no-store');
      const approval = ApproveDesktopHandoffInternalResponse.parse(approved.body);
      expect(Date.parse(approval.expiresAt) - before).toBeGreaterThan(4.9 * 60_000);
      expect(Date.parse(approval.expiresAt) - before).toBeLessThanOrEqual(5 * 60_000 + 1000);

      const issued = await issue(camille, challenge, approval.approvalId);
      expect(issued.status).toBe(200);
      expect(issued.headers['cache-control']).toBe('no-store');
      const handoff = IssueDesktopHandoffInternalResponse.parse(issued.body);
      expect(Date.parse(handoff.expiresAt) - before).toBeLessThanOrEqual(120_000 + 1000);
      const stored = await migrator.query<{ code_hash: string; revocation_generation: string }>(
        'select code_hash, revocation_generation, epoch from desktop_handoff_codes where user_id = $1',
        [camille.userId],
      );
      expect(stored.rows).toEqual([
        {
          code_hash: createHash('sha256').update(handoff.code).digest('hex'),
          revocation_generation: '0',
          epoch,
        },
      ]);
      expect(
        (
          await migrator.query('select 1 from desktop_handoff_approvals where user_id = $1', [
            camille.userId,
          ])
        ).rowCount,
      ).toBe(0);

      const redeemed = await redeem(handoff.code, verifier);
      expect(redeemed.status).toBe(200);
      expect(redeemed.headers['cache-control']).toBe('no-store');
      const body = RedeemDesktopHandoffInternalResponse.parse(redeemed.body);
      expect(body.session.persistent).toBe(true);
      expect(Date.parse(body.session.expiresAt) - Date.now()).toBeGreaterThan(29 * 24 * 3_600_000);
      expect(body.user).toMatchObject({ id: camille.userId, email: camille.email });
      expect(await isActive(body.token)).toBe(true);
      expect(await isActive(camille.token)).toBe(true);
      const [opened] = await systemQuery<{
        organization_id: string | null;
        member_id: string | null;
        authenticated_at: Date | null;
        persistent: boolean;
      }>(
        'select organization_id, member_id, authenticated_at, persistent from sessions where id = $1',
        [body.session.id],
      );
      expect(opened).toEqual({
        organization_id: atelierNord,
        member_id: memberId,
        authenticated_at: null,
        persistent: true,
      });

      const listed = await call(
        'get',
        `/internal/v1/users/${camille.userId}/sessions?currentSessionId=${camille.sessionId}`,
        user(camille.userId),
      );
      const page = ListUserSessionsInternalResponse.parse(listed.body);
      expect(page.items.find((item) => item.id === body.session.id)?.device).toEqual({
        type: 'desktop',
        browser: 'Cadenway Desktop',
        browserVersion: '1',
        os: 'Windows',
        osVersion: null,
      });
      const [told] = await systemQuery<{ payload: Record<string, unknown> }>(
        `select payload from outbox_events
          where event_name = 'session.opened-on-new-device.v1' and payload->>'sessionId' = $1`,
        [body.session.id],
      );
      expect(told?.payload).toMatchObject({
        userId: camille.userId,
        client: { device: { browser: 'Cadenway Desktop', browserVersion: '1' } },
      });
      expect(JSON.stringify(told?.payload)).not.toContain(handoff.code);
    });

    it('spends a code at its first redemption, a wrong verifier included', async () => {
      const ines = await signedIn('Ines');
      const { code, verifier } = await codeOf(ines);

      const wrong = await redeem(code, pkce().verifier);
      expect(wrong.status).toBe(422);
      expect(wrong.body).toMatchObject({ code: 'auth.desktop-handoff-refused' });
      expect((await redeem(code, verifier)).status).toBe(422);

      const second = await codeOf(ines);
      expect((await redeem(second.code, second.verifier)).status).toBe(200);
      const replayed = await redeem(second.code, second.verifier);
      expect(replayed.status).toBe(422);
      expect(replayed.body).toMatchObject({ code: 'auth.desktop-handoff-refused' });
      expect(
        (await redeem(randomBytes(32).toString('base64url'), second.verifier)).body,
      ).toMatchObject({ code: 'auth.desktop-handoff-refused' });
    });

    it('opens at most one session for concurrent redemptions of one code', async () => {
      const lea = await signedIn('Lea');
      const { code, verifier } = await codeOf(lea);

      const answers = await Promise.all(
        Array.from({ length: 5 }, async () => (await redeem(code, verifier)).status),
      );

      expect(answers.filter((status) => status === 200)).toHaveLength(1);
      expect(answers.filter((status) => status === 422)).toHaveLength(4);
    });

    it('refuses an expired code by the database clock', async () => {
      const hugo = await signedIn('Hugo');
      const { code, verifier } = await codeOf(hugo);
      await migrator.query(
        "update desktop_handoff_codes set expires_at = now() - interval '1 second' where user_id = $1",
        [hugo.userId],
      );

      expect((await redeem(code, verifier)).body).toMatchObject({
        code: 'auth.desktop-handoff-refused',
      });
    });

    it('refuses a code and an approval of another epoch as unknown ones', async () => {
      const zoe = await signedIn('Zoe');
      const { code, verifier } = await codeOf(zoe);
      await migrator.query('update desktop_handoff_codes set epoch = 6 where user_id = $1', [
        zoe.userId,
      ]);
      expect((await redeem(code, verifier)).status).toBe(422);

      const { challenge } = pkce();
      const approvalId = await approvalOf(zoe, challenge);
      await migrator.query('update desktop_handoff_approvals set epoch = 8 where id = $1', [
        approvalId,
      ]);
      const refused = await issue(zoe, challenge, approvalId);
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({
        code: 'auth.reauthentication-required',
        details: { methods: ['password'] },
      });
    });
  });

  describe('the approval through the company SSO', () => {
    it('approves through the identity provider, issues a code and opens a desktop session', async () => {
      const ines = await ssoSignedIn('Ines');
      const { verifier, challenge } = pkce();
      const receipt = await ssoReceiptOf(ines, challenge);
      // The flow is stored apart from the federated flows, with its challenge and epoch.
      expect(
        await systemQuery<{ code_challenge: string; epoch: number }>(
          'select code_challenge, epoch from desktop_handoff_sso_flows where session_id = $1',
          [ines.sessionId],
        ),
      ).toEqual([{ code_challenge: challenge, epoch }]);
      expect(
        await systemQuery(
          `select id from federated_sign_in_flows
            where state -> 'reauthentication' ->> 'sessionId' = $1`,
          [ines.sessionId],
        ),
      ).toEqual([]);

      // Neither the re-authentication finish nor the sign-in finish takes the receipt.
      const asWindow = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/reauthentication/sso/finish`,
        user(ines.userId),
        { receipt },
      );
      expect(asWindow.status).toBe(422);
      expect(asWindow.body).toMatchObject({ code: 'auth.sso-reauthentication-expired' });

      // The window the password sign-in opened has ended; the approval opens none.
      await systemQuery(
        "update sessions set authenticated_at = authenticated_at - interval '11 minutes' where id = $1",
        [ines.sessionId],
      );
      const finished = await finishSsoApproval(ines, receipt);
      expect(finished.status).toBe(200);
      expect(finished.headers['cache-control']).toBe('no-store');
      const approval = FinishDesktopHandoffSsoApprovalInternalResponse.parse(finished.body);
      const recent = await call(
        'get',
        `/internal/v1/sessions/${ines.sessionId}/recent-authentication`,
        user(ines.userId),
      );
      expect(recent.status).toBe(403);

      const replay = await finishSsoApproval(ines, receipt);
      expect(replay.status).toBe(422);
      expect(replay.body).toMatchObject({ code: 'auth.sso-reauthentication-expired' });

      const issued = await issue(ines, challenge, approval.approvalId);
      expect(issued.status).toBe(200);
      const code = IssueDesktopHandoffInternalResponse.parse(issued.body).code;
      expect((await redeem(code, verifier)).status).toBe(200);
    });

    it('refuses a re-authentication receipt, and the receipt of a flow of another epoch', async () => {
      const ines = await ssoSignedIn('Ines');
      const started = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/reauthentication/sso`,
        user(ines.userId),
        {},
      );
      expect(started.status).toBe(200);
      const flow = StartDesktopHandoffSsoApprovalInternalResponse.parse(started.body);
      secrets.push(flow.browserBinding);
      const callback = await call(
        'post',
        samlCallback,
        anonymous,
        answerSaml(flow.authorizationUrl, flow.browserBinding, ines.subject),
      );
      const windowReceipt = CompleteSamlSignInInternalResponse.parse(callback.body);
      expect(windowReceipt.purpose).toBe('reauthentication');
      secrets.push(windowReceipt.receipt);

      const asApproval = await finishSsoApproval(ines, windowReceipt.receipt);
      expect(asApproval.status).toBe(422);
      expect(asApproval.body).toMatchObject({ code: 'auth.sso-reauthentication-expired' });
      // Not consumed there: it still opens the window it was started for.
      const window = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/reauthentication/sso/finish`,
        user(ines.userId),
        { receipt: windowReceipt.receipt },
      );
      expect(window.status).toBe(200);

      const { challenge } = pkce();
      const receipt = await ssoReceiptOf(ines, challenge);
      await migrator.query('update desktop_handoff_sso_flows set epoch = 6 where session_id = $1', [
        ines.sessionId,
      ]);
      const otherEpoch = await finishSsoApproval(ines, receipt);
      expect(otherEpoch.status).toBe(422);
      expect(otherEpoch.body).toMatchObject({ code: 'auth.sso-reauthentication-expired' });
      expect(
        await migrator.query('select id from desktop_handoff_approvals where session_id = $1', [
          ines.sessionId,
        ]),
      ).toMatchObject({ rows: [] });
    });

    it('refuses a finish superseded by a newer start while it read the membership', async () => {
      const ines = await ssoSignedIn('Ines');
      const older = pkce();
      const olderReceipt = await ssoReceiptOf(ines, older.challenge);
      let reached = (): void => undefined;
      const reading = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let release = (): void => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const read = findMembershipProof.getMockImplementation();
      if (read === undefined) throw new Error('The membership authority has no implementation.');
      // The membership read of the older finish, between its consumption and its last transaction.
      findMembershipProof.mockImplementationOnce(async (organizationId, userId) => {
        reached();
        await released;
        return read(organizationId, userId);
      });
      const olderFinish = finishSsoApproval(ines, olderReceipt);
      await reading;

      const newer = pkce();
      const newerFinish = await finishSsoApproval(ines, await ssoReceiptOf(ines, newer.challenge));
      expect(newerFinish.status).toBe(200);
      const approval = FinishDesktopHandoffSsoApprovalInternalResponse.parse(newerFinish.body);
      release();
      const superseded = await olderFinish;
      expect(superseded.status).toBe(422);
      expect(superseded.body).toMatchObject({ code: 'auth.sso-reauthentication-expired' });

      expect(
        await systemQuery<{ code_challenge: string }>(
          'select code_challenge from desktop_handoff_approvals where session_id = $1',
          [ines.sessionId],
        ),
      ).toEqual([{ code_challenge: newer.challenge }]);
      expect((await issue(ines, newer.challenge, approval.approvalId)).status).toBe(200);
    });

    it('lets the expiry sweep of the federation flows delete an expired flow', async () => {
      const ines = await ssoSignedIn('Ines');
      expect((await startSsoApproval(ines, pkce().challenge)).status).toBe(200);
      await migrator.query(
        "update desktop_handoff_sso_flows set expires_at = now() - interval '1 second' where session_id = $1",
        [ines.sessionId],
      );

      await app
        .get(PurgeExpiredFederation, { strict: false })
        .execute(new AbortController().signal);

      expect(
        await systemQuery('select id from desktop_handoff_sso_flows where session_id = $1', [
          ines.sessionId,
        ]),
      ).toEqual([]);
    });

    it('answers the refusals of the company SSO start', async () => {
      const camille = await signedIn('Camille');
      const { challenge } = pkce();
      const password = await startSsoApproval(camille, challenge);
      expect(password.status).toBe(403);
      expect(password.body).toMatchObject({
        code: 'auth.reauthentication-required',
        details: { methods: ['password'] },
      });

      const ines = await ssoSignedIn('Ines');
      const malformed = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/desktop-handoff-approvals/sso`,
        user(ines.userId),
        { codeChallengeMethod: 'S256' },
      );
      expect(malformed.status).toBe(400);
      const other = await startSsoApproval({ ...ines, userId: camille.userId }, challenge);
      expect(other.status).toBe(404);
      expect(other.body).toMatchObject({ code: 'session.not-found' });

      expect((await startSsoApproval(ines, challenge, 1_796_900_002_000)).status).toBe(200);
      const late = await startSsoApproval(ines, challenge, 1_796_900_001_000);
      expect(late.status).toBe(409);
      expect(late.body).toMatchObject({ code: 'auth.sso-reauthentication-superseded' });
      // The re-authentication flows are ordered apart: an older sequence still starts one.
      const window = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/reauthentication/sso`,
        user(ines.userId),
        { attemptSequence: 1_796_900_001_000 },
      );
      expect(window.status).toBe(200);
    });
  });

  describe('POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals', () => {
    it('counts a wrong password as the re-authentication does, and stores nothing', async () => {
      const camille = await signedIn('Camille');
      const { challenge } = pkce();

      const wrong = await approve(camille, challenge, { password: 'not-the-password-of-camille' });

      expect(wrong.status).toBe(422);
      expect(wrong.body).toMatchObject({
        code: 'auth.password-incorrect',
        details: { remainingAttempts: 4 },
      });
      expect(
        (
          await migrator.query('select 1 from desktop_handoff_approvals where user_id = $1', [
            camille.userId,
          ])
        ).rowCount,
      ).toBe(0);
    });

    it('refuses a password with a code, no proof, another session and a malformed challenge', async () => {
      const camille = await signedIn('Camille');
      const ines = await signedIn('Ines');
      const { challenge } = pkce();

      expect((await approve(camille, challenge, { password, code: '123456' })).status).toBe(400);
      expect((await approve(camille, challenge, {})).status).toBe(400);
      expect((await approve(camille, 'not-a-challenge')).status).toBe(400);
      const other = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/desktop-handoff-approvals`,
        user(camille.userId),
        { codeChallenge: challenge, codeChallengeMethod: 'S256', password },
      );
      expect(other.status).toBe(404);
      expect(other.body).toMatchObject({ code: 'session.not-found' });
    });

    it('keeps one unused approval per session and opens no window of recent authentication', async () => {
      const camille = await signedIn('Camille');
      await systemQuery(
        "update sessions set authenticated_at = authenticated_at - interval '11 minutes' where id = $1",
        [camille.sessionId],
      );
      const first = pkce();
      const second = pkce();
      const firstApproval = await approvalOf(camille, first.challenge);
      const secondApproval = await approvalOf(camille, second.challenge);

      expect(
        (
          await migrator.query<{ id: string }>(
            'select id from desktop_handoff_approvals where session_id = $1',
            [camille.sessionId],
          )
        ).rows,
      ).toEqual([{ id: secondApproval }]);
      expect((await issue(camille, first.challenge, firstApproval)).status).toBe(403);
      const recent = await call(
        'get',
        `/internal/v1/sessions/${camille.sessionId}/recent-authentication`,
        user(camille.userId),
      );
      expect(recent.status).toBe(403);
    });

    it('requires the authenticator code of an account with two-step verification', async () => {
      const camille = await signedIn('Camille');
      const secret = await enroll(camille);
      const { challenge, verifier } = pkce();

      const byPassword = await approve(camille, challenge);
      expect(byPassword.status).toBe(403);
      expect(byPassword.body).toMatchObject({
        code: 'auth.reauthentication-required',
        details: { methods: ['authenticator-app'] },
      });

      const byCode = await approve(camille, challenge, {
        code: await appCode(camille.userId, secret),
      });
      expect(byCode.status).toBe(200);
      const issued = await issue(
        camille,
        challenge,
        ApproveDesktopHandoffInternalResponse.parse(byCode.body).approvalId,
      );
      expect(issued.status).toBe(200);
      expect(
        (await redeem(IssueDesktopHandoffInternalResponse.parse(issued.body).code, verifier))
          .status,
      ).toBe(200);
    });
  });

  describe('POST /internal/v1/sessions/{sessionId}/desktop-handoffs', () => {
    it('answers 403 with the methods without an approval, or for another challenge or session', async () => {
      const camille = await signedIn('Camille');
      const second = await signIn(camille);
      const { challenge } = pkce();
      const approvalId = await approvalOf(camille, challenge);

      for (const response of [
        await issue(camille, challenge),
        await issue(camille, pkce().challenge, approvalId),
        await issue(second, challenge, approvalId),
      ]) {
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({
          code: 'auth.reauthentication-required',
          details: { methods: ['password'] },
        });
      }
      expect((await issue(camille, challenge, approvalId)).status).toBe(200);
      expect((await issue(camille, challenge, approvalId)).status).toBe(403);
    });

    it('refuses an expired approval and the session of another person', async () => {
      const camille = await signedIn('Camille');
      const ines = await signedIn('Ines');
      const { challenge } = pkce();
      const approvalId = await approvalOf(camille, challenge);

      const other = await call(
        'post',
        `/internal/v1/sessions/${ines.sessionId}/desktop-handoffs`,
        user(camille.userId),
        { codeChallenge: challenge, codeChallengeMethod: 'S256', approvalId },
      );
      expect(other.status).toBe(404);
      expect(other.body).toMatchObject({ code: 'session.not-found' });

      await migrator.query(
        "update desktop_handoff_approvals set expires_at = now() - interval '1 second' where id = $1",
        [approvalId],
      );
      expect((await issue(camille, challenge, approvalId)).status).toBe(403);
    });
  });

  describe('the session revocation generation', () => {
    it('lets an approval made after an advance through', async () => {
      const camille = await signedIn('Camille');
      expect((await revokeOthers(camille)).status).toBe(200);
      expect(await generationOf(camille.userId)).toBe(1);

      const { code, verifier } = await codeOf(camille);

      expect((await redeem(code, verifier)).status).toBe(200);
    });

    it('refuses the issue of an approval made before an advance', async () => {
      const camille = await signedIn('Camille');
      const { challenge } = pkce();
      const approvalId = await approvalOf(camille, challenge);

      expect((await revokeOthers(camille)).status).toBe(200);

      expect((await issue(camille, challenge, approvalId)).status).toBe(403);
    });

    it('refuses the redemption of a code issued before an advance', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);

      expect((await revokeOthers(camille)).status).toBe(200);

      expect((await redeem(code, verifier)).status).toBe(422);
    });

    it('refuses the code of an account that turned two-step verification on after its issue', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);

      await enroll(camille);

      expect(await generationOf(camille.userId)).toBe(1);
      expect((await redeem(code, verifier)).status).toBe(422);
    });

    it('refuses the code of an account whose deletion was scheduled after its issue', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);

      const scheduled = await call(
        'post',
        `/internal/v1/users/${camille.userId}/deletion`,
        user(camille.userId),
        { sessionId: camille.sessionId },
      );
      expect(scheduled.status).toBe(202);

      expect(await generationOf(camille.userId)).toBe(1);
      expect((await redeem(code, verifier)).status).toBe(422);
    });

    it('ends the desktop session with the others when the generation advances after it opened', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);
      const opened = RedeemDesktopHandoffInternalResponse.parse(
        (await redeem(code, verifier)).body,
      );

      const revoked = await revokeOthers(camille);

      expect(revoked.body).toEqual({ revokedCount: 1 });
      expect(await isActive(opened.token)).toBe(false);
      expect(await isActive(camille.token)).toBe(true);
    });

    it('refuses a redemption whose last transaction waited for an advance', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);
      const held = await holdGeneration(camille.userId);

      const pending = redeem(code, verifier);
      await someoneWaits();
      await held.release(true);

      expect((await pending).status).toBe(422);
      const sessions = await systemQuery<{ count: number }>(
        'select count(*)::int as count from sessions where user_id = $1',
        [camille.userId],
      );
      expect(sessions).toEqual([{ count: 1 }]);
    });

    it('opens the session once a lock holder that did not advance commits', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);
      const held = await holdGeneration(camille.userId);

      const pending = redeem(code, verifier);
      await someoneWaits();
      await held.release(false);

      expect((await pending).status).toBe(200);
    });

    it('refuses an issue that waited for an advance and stores no code', async () => {
      const camille = await signedIn('Camille');
      const { challenge } = pkce();
      const approvalId = await approvalOf(camille, challenge);
      const held = await holdGeneration(camille.userId);

      const pending = issue(camille, challenge, approvalId);
      await someoneWaits();
      await held.release(true);

      expect((await pending).status).toBe(403);
      expect(
        (
          await migrator.query('select 1 from desktop_handoff_codes where user_id = $1', [
            camille.userId,
          ])
        ).rowCount,
      ).toBe(0);
    });

    it('records the generation that an approval waited for', async () => {
      const camille = await signedIn('Camille');
      const { challenge, verifier } = pkce();
      const held = await holdGeneration(camille.userId);

      const pending = approve(camille, challenge);
      await someoneWaits();
      await held.release(true);
      const approved = await pending;

      expect(approved.status).toBe(200);
      const rows = await migrator.query<{ revocation_generation: string }>(
        'select revocation_generation from desktop_handoff_approvals where user_id = $1',
        [camille.userId],
      );
      expect(rows.rows).toEqual([{ revocation_generation: '1' }]);
      const issued = await issue(
        camille,
        challenge,
        ApproveDesktopHandoffInternalResponse.parse(approved.body).approvalId,
      );
      expect(issued.status).toBe(200);
      expect(
        (await redeem(IssueDesktopHandoffInternalResponse.parse(issued.body).code, verifier))
          .status,
      ).toBe(200);
    });
  });

  describe('the issuing session', () => {
    it('refuses the redemption once the issuing session signed out', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);

      expect(
        (await call('delete', `/internal/v1/sessions/${camille.sessionId}`, user(camille.userId)))
          .status,
      ).toBe(204);

      expect((await redeem(code, verifier)).status).toBe(422);
    });

    it('leaves the desktop session open when the issuing session signs out after it', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);
      const opened = RedeemDesktopHandoffInternalResponse.parse(
        (await redeem(code, verifier)).body,
      );

      await call('delete', `/internal/v1/sessions/${camille.sessionId}`, user(camille.userId));

      expect(await isActive(opened.token)).toBe(true);
    });

    it('refuses the redemption when a sign-out of the issuing session commits while it waits', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);
      const held = await holdGeneration(camille.userId);

      const pending = redeem(code, verifier);
      await someoneWaits();
      // The sign-out takes the generation row before the session: it ends the session in the
      // transaction that holds the row, and the redemption reads the session once it is let go.
      await lockHolder.query("select set_config('app.system_access', 'on', true)");
      await lockHolder.query(
        'update sessions set revoked_at = now(), version = version + 1 where id = $1',
        [camille.sessionId],
      );
      await held.release(false);

      expect((await pending).status).toBe(422);
      expect(await isActive(camille.token)).toBe(false);
    });

    it('refuses a code that expired while the last transaction waited for the issuing session', async () => {
      const camille = await signedIn('Camille');
      const { code, verifier } = await codeOf(camille);
      await migrator.query(
        "update desktop_handoff_codes set expires_at = now() + interval '3 seconds' where user_id = $1",
        [camille.userId],
      );
      // A change of organization of the issuing session holds its row, not the generation.
      await lockHolder.query('begin');
      await lockHolder.query("select set_config('app.system_access', 'on', true)");
      await lockHolder.query('select id from sessions where id = $1 for update', [
        camille.sessionId,
      ]);

      const pending = redeem(code, verifier);
      await someoneWaits();
      await new Promise((resolve) => setTimeout(resolve, 3_500));
      await lockHolder.query('commit');

      const refused = await pending;
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'auth.desktop-handoff-refused' });
      const sessions = await systemQuery<{ count: number }>(
        'select count(*)::int as count from sessions where user_id = $1',
        [camille.userId],
      );
      expect(sessions).toEqual([{ count: 1 }]);
    });

    it('verifies the SAML source membership of the issuing session with Organization', async () => {
      const camille = await signedIn('Camille');
      const memberId = randomUUID();
      await systemQuery(
        'update sessions set saml_organization_id = $2, saml_member_id = $3 where id = $1',
        [camille.sessionId, atelierNord, memberId],
      );

      membershipProofs.set(`${atelierNord}/${camille.userId}`, new Error('unavailable'));
      const unverifiable = await codeOf(camille);
      const unavailable = await redeem(unverifiable.code, unverifiable.verifier);
      expect(unavailable.status).toBe(503);
      expect(unavailable.body).toMatchObject({ code: 'organization.unavailable' });
      expect((await redeem(unverifiable.code, unverifiable.verifier)).status).toBe(422);

      membershipProofs.delete(`${atelierNord}/${camille.userId}`);
      const ended = await codeOf(camille);
      expect((await redeem(ended.code, ended.verifier)).status).toBe(422);

      membershipProofs.set(`${atelierNord}/${camille.userId}`, {
        memberId,
        role: 'member',
        version: 1,
      });
      const active = await codeOf(camille);
      const opened = await redeem(active.code, active.verifier);
      expect(opened.status).toBe(200);
      const [bound] = await systemQuery<{ saml_organization_id: string; saml_member_id: string }>(
        'select saml_organization_id, saml_member_id from sessions where id = $1',
        [RedeemDesktopHandoffInternalResponse.parse(opened.body).session.id],
      );
      expect(bound).toEqual({ saml_organization_id: atelierNord, saml_member_id: memberId });
    });
  });

  describe('the erasure of an account', () => {
    it('takes the generation before the sessions, as a repeated sign-out does', async () => {
      const camille = await signedIn('Camille');
      expect(
        (await call('delete', `/internal/v1/sessions/${camille.sessionId}`, user(camille.userId)))
          .status,
      ).toBe(204);
      // The ended session row is held, so the erasure and the sign-out both have to wait for it.
      await lockHolder.query('begin');
      await lockHolder.query("select set_config('app.system_access', 'on', true)");
      await lockHolder.query('select id from sessions where id = $1 for update', [
        camille.sessionId,
      ]);

      const erasure = app
        .get(EraseUserSessions, { strict: false })
        .execute({ userId: camille.userId });
      await someoneWaits();
      // The erasure already holds the generation while it waits for the session row.
      await lockHolder.query('savepoint probe');
      await expect(
        lockHolder.query(
          'select user_id from session_revocation_generations where user_id = $1 for update nowait',
          [camille.userId],
        ),
      ).rejects.toMatchObject({ code: '55P03' });
      await lockHolder.query('rollback to savepoint probe');
      const signOut = call(
        'delete',
        `/internal/v1/sessions/${camille.sessionId}`,
        user(camille.userId),
      );
      await vi.waitFor(
        async () => {
          const waiting = await migrator.query<{ count: number }>(
            'select count(*)::int as count from pg_locks where not granted',
          );
          expect(waiting.rows[0]?.count ?? 0).toBeGreaterThan(1);
        },
        { timeout: 10_000, interval: 50 },
      );
      await lockHolder.query('commit');

      // In the reverse order the erasure would hold the session the sign-out waits for, and the
      // sign-out the generation the erasure needs: PostgreSQL would abort one of them as a deadlock.
      await expect(erasure).resolves.toBeUndefined();
      expect((await signOut).status).toBe(404);
      const sessions = await systemQuery<{ count: number }>(
        'select count(*)::int as count from sessions where user_id = $1',
        [camille.userId],
      );
      expect(sessions).toEqual([{ count: 0 }]);
    });
  });

  it('logs no password, code, verifier or token', () => {
    const logs = logLines.join('\n');
    for (const secret of secrets) {
      expect(logs).not.toContain(secret);
    }
  });
});
