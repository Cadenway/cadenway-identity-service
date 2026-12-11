import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { runWithOrganizationContext } from '@cadenway/nest-common';
import { SystemTransactionRunner, TenantTransactionRunner } from '@cadenway/nest-common/database';
import { inArray } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { RequestDeadlineExceeded } from '../../../../../domain/errors/federated-sign-in/request-deadline-exceeded.error.js';
import { SignInChallenge } from '../../../../../domain/aggregates/two-step/sign-in-challenge.aggregate.js';
import { federatedSignInFlows } from '../../schemas/federated-sign-in/federated-sign-in-flow.schema.js';
import { samlAccountLinks } from '../../schemas/federated-sign-in/saml-account-link.schema.js';
import { samlAssertionReplays } from '../../schemas/federated-sign-in/saml-assertion-replay.schema.js';
import { SystemExpiredFederationUnitOfWork } from '../../transactions/federated-sign-in/system-expired-federation.unit-of-work.js';
import { SystemSocialFlowUnitOfWork } from '../../transactions/federated-sign-in/system-social-flow.unit-of-work.js';
import { DrizzleSignInChallengeRepository } from '../two-step/drizzle-sign-in-challenge.repository.js';
import { DrizzleFederatedAccountLinkRepository } from './drizzle-federated-account-link.repository.js';
import { DrizzleFederatedSignInFlowRepository } from './drizzle-federated-sign-in-flow.repository.js';
import { DrizzleSamlAssertionReplayGuard } from './drizzle-saml-assertion-replay-guard.repository.js';

const composeFile = fileURLToPath(
  new URL('../../../../../../../../compose.dev.yaml', import.meta.url),
);
const project = `identity-federated-persistence-${String(process.pid)}`;
const organizationId = '01938f6e-6d1a-7c3e-9a51-2f0c4b8d7e10';
const anotherOrganizationId = '01938f6e-0000-7000-8000-000000000072';
const userId = '01938f6e-8a42-7d5b-b2c9-5e1f3a6d9c24';
const anotherUserId = '01938f6e-0000-7000-8000-000000000073';
const flowId = '01938f6e-0000-7000-8000-000000000071';
const stateHash = 'a'.repeat(64);
const browserBindingHash = 'b'.repeat(64);
const receiptHash = 'c'.repeat(64);
const connection = { provider: 'google', issuer: 'https://issuer.example' } as const;
const identity = { ...connection, subject: 'subject-1' } as const;
const saml = {
  provider: 'saml',
  issuer: 'https://sso.example.test',
  subject: 'stable-subject',
  organizationId,
  connectionId: 'directory',
} as const;
const issuedAt = new Date('2026-11-21T12:00:00Z');
const checkedAt = new Date('2026-11-21T12:01:00Z');

/** The identity digest the repository computes. */
function digestOf(subjectIdentity: { provider: string; issuer: string; subject: string }): string {
  return createHash('sha256')
    .update(
      JSON.stringify([subjectIdentity.provider, subjectIdentity.issuer, subjectIdentity.subject]),
      'utf8',
    )
    .digest('hex');
}

function compose(...args: string[]): string {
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

describe('federated sign-in persistence', () => {
  let pool: pg.Pool | undefined;
  /** The application role's connection string of the run. */
  let appUrl = '';
  let runner: SystemTransactionRunner;
  let tenantRunner: TenantTransactionRunner;

  beforeAll(async () => {
    compose('up', '--detach', '--wait', '--wait-timeout', '120', '--pull', 'never', 'postgres');
    const port = compose('port', 'postgres', '5432').trim().split(':').at(-1);
    if (port === undefined) throw new Error('PostgreSQL has no test port.');
    // As the migration container does: the migrations, then the unique indexes on active links,
    // which src/migrate.ts builds concurrently once they committed.
    vi.stubEnv(
      'MIGRATION_DATABASE_URL',
      `postgres://identity_migrator:identity_migrator@127.0.0.1:${port}/identity`,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await import('../../../../../../../migrate.js');
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
    appUrl = `postgres://identity_app:identity_app@127.0.0.1:${port}/identity`;
    pool = new pg.Pool({ connectionString: appUrl });
    runner = new SystemTransactionRunner(pool);
    tenantRunner = new TenantTransactionRunner(pool);
    await runner.run(({ client }) =>
      client.query(
        `insert into users (id, email, name)
          values ($1, 'camille@example.test', 'Camille'), ($2, 'ines@example.test', 'Inès')`,
        [userId, anotherUserId],
      ),
    );
  });

  afterAll(async () => {
    try {
      await pool?.end();
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('binds a verified identity to one account while active and reuses its single row once revoked', async () => {
    const links = (scope: Parameters<Parameters<typeof runner.run>[0]>[0]) =>
      new DrizzleFederatedAccountLinkRepository(scope);
    const first = await runner.run((scope) => links(scope).insert(userId, identity));
    expect(first).not.toBeNull();
    if (first === null) throw new Error('Expected an account link.');
    await expect(runner.run((scope) => links(scope).insert(userId, identity))).resolves.toBeNull();
    await runner.run(async (scope) => {
      const repository = links(scope);
      expect(await repository.findByIdentity(identity)).toEqual(first);
      expect(await repository.findByIdentity({ ...identity, subject: 'SUBJECT-1' })).toBeNull();
      expect(await repository.findById(userId, first.id, connection)).toEqual(first);
      expect(await repository.insertSocial(anotherUserId, identity, 'app-1', null)).toBeNull();
      expect(await repository.revoke(userId, first.id, connection)).toBe(true);
    });

    // The same account links the identity again: its row is reactivated under a new link id.
    const again = await runner.run((scope) =>
      links(scope).insertSocial(userId, identity, 'app-1', '@cm'),
    );
    expect(again).toMatchObject({
      identity,
      clientId: 'app-1',
      accountLabel: '@cm',
      lastUsedAt: null,
    });
    expect(again?.id).not.toBe(first.id);
    await runner.run(async (scope) => {
      expect(await links(scope).findById(userId, first.id, connection)).toBeNull();
      expect(await links(scope).revoke(userId, again?.id ?? '', connection)).toBe(true);
    });

    // Another account links it: the same row moves to that account.
    const relinked = await runner.run((scope) =>
      links(scope).insertSocial(anotherUserId, identity, 'app-2', null),
    );
    if (relinked === null) throw new Error('Expected the identity to be linked again.');
    await runner.run(async (scope) => {
      const repository = links(scope);
      // The reactivated row records the application of its new link.
      expect(await repository.findByIdentity(identity)).toEqual({
        id: relinked.id,
        userId: anotherUserId,
        identity,
        status: 'active',
        clientId: 'app-2',
      });
      expect(await repository.activeOwner(identity)).toBe(anotherUserId);
      expect(await repository.listActiveSocial(userId)).toEqual([]);
      expect(await repository.listActiveSocial(anotherUserId)).toEqual([relinked]);
      // The lookup of the release before linking: one row per digest, no order.
      const { rows } = await scope.client.query(
        `select user_id, status from federated_account_links
          where provider = $1 and issuer = $2 and identity_hash = $3 limit 1`,
        [identity.provider, identity.issuer, digestOf(identity)],
      );
      expect(rows).toEqual([{ user_id: anotherUserId, status: 'active' }]);
      const count = await scope.client.query(
        'select count(*)::int as count from federated_account_links where identity_hash = $1',
        [digestOf(identity)],
      );
      expect(count.rows).toEqual([{ count: 1 }]);
      await repository.recordUse(relinked.id, '@ines', checkedAt);
      expect(await repository.listActiveSocial(anotherUserId)).toMatchObject([
        { accountLabel: '@ines', lastUsedAt: checkedAt },
      ]);
      // A receipt of the previous release captured no label: the stored one stays.
      await repository.recordUse(relinked.id, undefined, checkedAt);
      expect(await repository.listActiveSocial(anotherUserId)).toMatchObject([
        { accountLabel: '@ines' },
      ]);
      // A callback that captured no label clears it.
      await repository.recordUse(relinked.id, null, checkedAt);
      expect(await repository.listActiveSocial(anotherUserId)).toMatchObject([
        { accountLabel: null },
      ]);
    });

    // One active link per account and provider, whatever the identity.
    await expect(
      runner.run((scope) =>
        links(scope).insertSocial(anotherUserId, { ...identity, subject: 'subject-2' }, null, null),
      ),
    ).rejects.toThrow();
    await runner.run(async (scope) => {
      expect(await links(scope).revoke(anotherUserId, relinked.id, connection)).toBe(true);
    });
  });

  it('finds a link by its digest through the unique digest index', async () => {
    const plan = await runner.run(async ({ client }) => {
      await client.query('set local enable_seqscan = off');
      const { rows } = await client.query(
        `explain (format json)
         select * from federated_account_links
          where provider = $1 and issuer = $2 and identity_hash = $3 limit 1 for update`,
        [identity.provider, identity.issuer, digestOf(identity)],
      );
      return JSON.stringify(rows);
    });
    expect(plan).toContain('"Index Name":"federated_account_links_identity_hash_unique"');
    expect(plan).not.toContain('Sort');
  });
  it('isolates SAML links by organization and connection and ignores legacy unscoped links', async () => {
    const legacyId = '01938f6e-0000-7000-8000-000000000074';
    const digest = createHash('sha256')
      .update(JSON.stringify([saml.provider, saml.issuer, saml.subject]), 'utf8')
      .digest('hex');
    const otherOrganization = { ...saml, organizationId: anotherOrganizationId };
    const otherConnection = { ...saml, connectionId: 'another-directory' };

    await runner.run(async (scope) => {
      await scope.client.query(
        `insert into federated_account_links (id, user_id, provider, issuer, subject, identity_hash, status)
          values ($1, $2, 'saml', $3, $4, $5, 'active')`,
        [legacyId, anotherUserId, saml.issuer, saml.subject, digest],
      );
      const links = new DrizzleFederatedAccountLinkRepository(scope);
      expect(await links.findByIdentity(saml)).toBeNull();
      expect(await links.findById(anotherUserId, legacyId, saml)).toBeNull();

      const original = await links.insert(userId, saml);
      const otherTenant = await links.insert(anotherUserId, otherOrganization);
      const otherIdp = await links.insert(anotherUserId, otherConnection);
      if (original === null || otherTenant === null || otherIdp === null) {
        throw new Error('Expected independently scoped account links.');
      }
      expect(await links.findByIdentity(saml)).toEqual(original);
      expect(await links.findByIdentity(otherOrganization)).toEqual(otherTenant);
      expect(await links.findByIdentity(otherConnection)).toEqual(otherIdp);
      expect(await links.findById(userId, original.id, otherOrganization)).toBeNull();
      expect(await links.findById(userId, original.id, otherConnection)).toBeNull();
      expect(await links.insert(anotherUserId, saml)).toBeNull();
      expect(await links.revoke(userId, original.id, otherConnection)).toBe(false);
      expect(await links.revoke(userId, original.id, saml)).toBe(true);
      expect(await links.insert(anotherUserId, saml)).toBeNull();
    });

    await runWithOrganizationContext(
      { organizationId, actor: { type: 'user', id: userId }, role: null, scopes: [] },
      () =>
        tenantRunner.run(async (scope) => {
          const visible = await scope.db
            .select({ organizationId: samlAccountLinks.organizationId })
            .from(samlAccountLinks);
          expect(visible).toEqual([{ organizationId }, { organizationId }]);
          expect(() => new DrizzleFederatedAccountLinkRepository(scope)).toThrow(
            'Federated account links require a system transaction.',
          );
        }),
    );
  });

  it('claims each assertion once across connections to PostgreSQL and isolates other tenants', async () => {
    const first = new DrizzleSamlAssertionReplayGuard(runner);
    const second = new DrizzleSamlAssertionReplayGuard(runner);
    const expiry = new Date(Date.now() + 120_000);
    const key = JSON.stringify(['assertion', saml.issuer, '_same-test-assertion']);
    const results = await Promise.all([
      first.claim(saml, key, expiry),
      second.claim(saml, key, expiry),
    ]);
    expect(results.sort()).toEqual([false, true]);
    const otherOrganization = { ...saml, organizationId: anotherOrganizationId };
    await expect(second.claim(otherOrganization, key, expiry)).resolves.toBe(true);
    await expect(
      second.claim({ ...saml, connectionId: 'another-directory' }, key, expiry),
    ).resolves.toBe(true);

    await runWithOrganizationContext(
      { organizationId, actor: { type: 'user', id: userId }, role: null, scopes: [] },
      () =>
        tenantRunner.run(async ({ db }) => {
          expect(
            await db
              .select({ organizationId: samlAssertionReplays.organizationId })
              .from(samlAssertionReplays),
          ).toEqual([{ organizationId }, { organizationId }]);
        }),
    );
  });

  it('preserves the sign-up language beside the claimed flow without changing ordinary flows', async () => {
    const signUpStateHash = '4'.repeat(64);
    const ordinaryStateHash = '5'.repeat(64);
    const github = { provider: 'github', issuer: 'https://github.com' } as const;
    const createFlow = (id: string, hash: string) =>
      FederatedSignInFlow.issue(
        { id, connection: github, stateHash: hash, browserBindingHash, persistent: false },
        issuedAt,
      );

    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      await flows.insert(createFlow('01938f6e-0000-7000-8000-000000000075', signUpStateHash), 'fr');
      await flows.insert(createFlow('01938f6e-0000-7000-8000-000000000076', ordinaryStateHash));
    });

    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      const signup = await flows.findByStateHash(signUpStateHash);
      const ordinary = await flows.findByStateHash(ordinaryStateHash);
      expect(signup?.signupLanguage).toBe('fr');
      expect(ordinary?.signupLanguage).toBeUndefined();
      if (signup === null) throw new Error('Missing sign-up flow.');
      const claim = signup.flow.claim(
        { provider: 'github', stateHash: signUpStateHash, browserBindingHash },
        checkedAt,
      );
      expect(await flows.save(claim, signup.version)).toBe(true);
    });
    await runner.run(async (scope) => {
      const stored = await new DrizzleFederatedSignInFlowRepository(scope).findByStateHash(
        signUpStateHash,
      );
      expect(stored?.signupLanguage).toBe('fr');
      expect(stored?.flow.snapshot.phase.kind).toBe('claimed');
    });
  });

  it('claims once, rolls back an interrupted completion and consumes an authorization refusal', async () => {
    const currentIdentity = { ...identity, subject: 'subject-2' };
    const link = await runner.run((scope) =>
      new DrizzleFederatedAccountLinkRepository(scope).insert(userId, currentIdentity),
    );
    if (link === null) throw new Error('Expected an account link.');
    const flow = FederatedSignInFlow.issue(
      { id: flowId, connection, stateHash, browserBindingHash, persistent: true },
      issuedAt,
    );
    await runner.run((scope) => new DrizzleFederatedSignInFlowRepository(scope).insert(flow));
    await runner.run(async (scope) => {
      expect(
        () =>
          new DrizzleFederatedSignInFlowRepository({
            ...scope,
            kind: 'tenant',
            organizationId,
          }),
      ).toThrow('requires a system transaction');
      const stored = await new DrizzleFederatedSignInFlowRepository(scope).findByStateHash(
        stateHash,
      );
      if (stored === null) throw new Error('Missing flow.');
      expect(() =>
        stored.flow.claim(
          {
            provider: 'google',
            stateHash,
            browserBindingHash: 'd'.repeat(64),
          },
          checkedAt,
        ),
      ).toThrow();
      expect(() =>
        stored.flow.claim(
          {
            provider: 'google',
            stateHash,
            browserBindingHash,
          },
          new Date('2026-11-21T12:10:00Z'),
        ),
      ).toThrow();
    });
    const claim = () =>
      runner.run(async (scope) => {
        const flows = new DrizzleFederatedSignInFlowRepository(scope);
        const stored = await flows.findByStateHash(stateHash);
        if (stored?.flow.snapshot.phase.kind !== 'open') return false;
        return flows.save(
          stored.flow.claim({ provider: 'google', stateHash, browserBindingHash }, checkedAt),
          stored.version,
        );
      });
    expect((await Promise.all([claim(), claim()])).sort()).toEqual([false, true]);
    const complete = async (fail: boolean): Promise<void> =>
      runner.run(async (scope) => {
        const flows = new DrizzleFederatedSignInFlowRepository(scope);
        const stored = await flows.findByStateHash(stateHash);
        if (stored === null) throw new Error('Missing claim.');
        const completed = stored.flow.complete(
          { connection, subject: currentIdentity.subject },
          link,
          receiptHash,
          checkedAt,
        );
        expect(await flows.save(completed, stored.version)).toBe(true);
        if (fail) throw new Error('Rollback test.');
      });
    await expect(complete(true)).rejects.toThrow('Rollback test.');
    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      expect(await flows.findByReceiptHash(receiptHash)).toBeNull();
    });
    await complete(false);
    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      // The link finish never selects, so never locks, a sign-in receipt.
      expect(await flows.findLinkByReceiptHash(receiptHash)).toBeNull();
      const stored = await flows.findByReceiptHash(receiptHash);
      if (stored === null) throw new Error('Missing receipt.');
      // Written by a callback of the previous release: no label captured.
      expect(stored.accountLabel).toBeUndefined();
      expect(stored.clientId).toBeNull();
      const result = stored.flow.redeem(
        receiptHash,
        {
          account: { id: userId, enabled: true },
          link,
          activeMembership: null,
          maySignIn: false,
          twoStep: 'not-required',
        },
        checkedAt,
      );
      expect(result.decision).toEqual({ kind: 'refused' });
      expect(await flows.save(result.flow, stored.version)).toBe(true);
      expect(await flows.save(result.flow, stored.version)).toBe(false);
    });
  });

  it('keeps the application that verified a link callback beside the state', async () => {
    const linkStateHash = '1'.repeat(64);
    const linkReceiptHash = '2'.repeat(64);
    const microsoft = {
      provider: 'microsoft',
      issuer: 'https://login.microsoftonline.com/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/v2.0',
    } as const;
    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      await flows.insert(
        FederatedSignInFlow.issue(
          {
            id: '01938f6e-0000-7000-8000-000000000081',
            connection: microsoft,
            stateHash: linkStateHash,
            browserBindingHash,
            persistent: false,
            link: { userId, sessionId: '01938f6e-0000-7000-8000-000000000082' },
          },
          issuedAt,
        ),
      );
    });
    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      const stored = await flows.findByStateHash(linkStateHash);
      if (stored === null) throw new Error('Missing flow.');
      const claimed = stored.flow.claim(
        { provider: 'microsoft', stateHash: linkStateHash, browserBindingHash },
        checkedAt,
      );
      expect(await flows.save(claimed, stored.version)).toBe(true);
      const completed = claimed.completeLink(
        { kind: 'verified', proof: { connection: microsoft, subject: 'ms-1' } },
        linkReceiptHash,
        checkedAt,
      );
      expect(await flows.save(completed, stored.version + 1, undefined, 'atelier-nord-app')).toBe(
        true,
      );
    });
    await runner.run(async (scope) => {
      const stored = await new DrizzleFederatedSignInFlowRepository(scope).findLinkByReceiptHash(
        linkReceiptHash,
      );
      expect(stored?.clientId).toBe('atelier-nord-app');
      expect(JSON.stringify(stored?.flow.snapshot)).not.toContain('atelier-nord-app');
    });
  });

  it('round trips a bound challenge and clears its authority on ordinary sign-in replacement', async () => {
    const federation = {
      connection: saml,
      linkId: '01938f6e-0000-7000-8000-000000000079',
    } as const;
    const binding = {
      linkId: federation.linkId,
      memberId: '01938f6e-0000-7000-8000-000000000078',
      connection: {
        provider: federation.connection.provider,
        issuer: federation.connection.issuer,
        organizationId: federation.connection.organizationId,
        connectionId: federation.connection.connectionId,
      },
    };
    const boundHash = '8'.repeat(64);
    const ordinaryHash = '9'.repeat(64);
    await runner.run(async ({ db }) => {
      const repository = new DrizzleSignInChallengeRepository(db);
      await repository.replace(
        SignInChallenge.issue(anotherUserId, boundHash, true, issuedAt, binding),
      );
    });
    await runner.run(async ({ db }) => {
      const repository = new DrizzleSignInChallengeRepository(db);
      const stored = await repository.findByTokenHash(boundHash, true);
      expect(stored?.snapshot.federatedBinding).toEqual(binding);
      if (stored === null) throw new Error('Expected a federated challenge.');
      await repository.saveAssertion(stored.withAssertion('challenge', checkedAt));
      const withOptions = await repository.findByTokenHash(boundHash, true);
      expect(withOptions?.snapshot.federatedBinding).toEqual(binding);
      const ordinary = await repository.replace(
        SignInChallenge.issue(anotherUserId, ordinaryHash, false, checkedAt),
      );
      expect(ordinary.snapshot.federatedBinding).toBeNull();
      await expect(repository.findByTokenHash(boundHash, true)).resolves.toBeNull();
    });
  });

  it('commits a social claim before returning and rejects an enclosing transaction', async () => {
    const social = new SystemSocialFlowUnitOfWork(runner, () => Promise.resolve(true));
    const hash = 'e'.repeat(64);
    const socialIdentity = { ...identity, subject: 'unit-of-work-subject' };
    // Another account: an account has at most one active link of a provider.
    const link = await runner.run((scope) =>
      new DrizzleFederatedAccountLinkRepository(scope).insert(anotherUserId, socialIdentity),
    );
    expect(link).not.toBeNull();
    expect(await social.run((store) => store.findLink(socialIdentity))).toEqual(link);
    expect(
      await social.run((store) => store.findLink({ ...socialIdentity, subject: 'different' })),
    ).toBeNull();

    // A callback reads the link without its lock (to lock the account first), then locks it.
    const holder = await pool?.connect();
    if (holder === undefined) throw new Error('Missing pool.');
    try {
      await holder.query('begin');
      await holder.query('select 1 from federated_account_links where id = $1 for update', [
        link?.id,
      ]);
      expect(await social.run((store) => store.readLink(socialIdentity))).toEqual(link);
      const locked = social.run((store) => store.findLink(socialIdentity));
      await vi.waitFor(async () => {
        const rows = await runner.run(
          async ({ client }) =>
            (await client.query('select count(*)::int as waiting from pg_locks where not granted'))
              .rows as { waiting: number }[],
        );
        expect(rows[0]?.waiting).toBeGreaterThan(0);
      });
      await holder.query('commit');
      expect(await locked).toEqual(link);
    } finally {
      await holder.query('rollback').catch(() => undefined);
      holder.release();
    }

    await social.run(async (store) => {
      const allocatedId = await store.nextFlowId();
      expect(allocatedId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      await store.insert(
        FederatedSignInFlow.issue(
          {
            id: allocatedId,
            connection,
            stateHash: hash,
            browserBindingHash,
            persistent: false,
          },
          issuedAt,
        ),
      );
    });
    await social.run(async (store) => {
      const record = await store.findByStateHash(hash);
      if (record === null) throw new Error('Missing flow.');
      const claimed = record.flow.claim(
        { provider: 'google', stateHash: hash, browserBindingHash },
        checkedAt,
      );
      expect(await store.save(claimed, record.version)).toBe(true);
    });
    await runner.run(async (scope) => {
      const record = await new DrizzleFederatedSignInFlowRepository(scope).findByStateHash(hash);
      expect(record?.flow.snapshot.phase.kind).toBe('claimed');
      await expect(social.run(() => Promise.resolve(undefined))).rejects.toThrow();
    });
    const rolledBackHash = 'f'.repeat(64);
    await expect(
      social.run(async (store) => {
        await store.insert(
          FederatedSignInFlow.issue(
            {
              id: await store.nextFlowId(),
              connection,
              stateHash: rolledBackHash,
              browserBindingHash,
              persistent: false,
            },
            issuedAt,
          ),
        );
        throw new Error('Rollback social flow.');
      }),
    ).rejects.toThrow('Rollback social flow.');
    await runner.run(async (scope) => {
      const record = await new DrizzleFederatedSignInFlowRepository(scope).findByStateHash(
        rolledBackHash,
      );
      expect(record).toBeNull();
    });
  });

  it('wakes the relay only after a sign-up transaction with an outbox append commits', async () => {
    const wake = vi.fn();
    const social = new SystemSocialFlowUnitOfWork(
      runner,
      () => Promise.resolve(true),
      () => undefined,
      (_scope, onAppend) => ({
        provision: () => {
          onAppend();
          return Promise.resolve(null);
        },
      }),
      wake,
    );
    const signup = {
      identity,
      clientId: 'app-1',
      email: 'camille@example.test',
      name: 'Camille',
      language: 'fr',
      now: checkedAt,
      accountLabel: null,
    };

    await social.run(async (store) => {
      await store.provisionSignUp(signup);
      expect(wake).not.toHaveBeenCalled();
    });
    expect(wake).toHaveBeenCalledTimes(1);

    await expect(
      social.run(async (store) => {
        await store.provisionSignUp(signup);
        throw new Error('Rollback sign-up.');
      }),
    ).rejects.toThrow('Rollback sign-up.');
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it('rolls back a claim whose last statement ends past the request deadline', async () => {
    let leftMs = 5_000;
    const social = new SystemSocialFlowUnitOfWork(
      runner,
      () => Promise.resolve(true),
      () => leftMs,
    );
    const deadlineStateHash = '3'.repeat(64);
    await social.run(async (store) => {
      await store.insert(
        FederatedSignInFlow.issue(
          {
            id: await store.nextFlowId(),
            connection,
            stateHash: deadlineStateHash,
            browserBindingHash,
            persistent: false,
          },
          issuedAt,
        ),
      );
    });
    const claim = () =>
      social.run(async (store) => {
        const stored = await store.findByStateHash(deadlineStateHash);
        if (stored === null) throw new Error('Missing flow.');
        const saved = await store.save(
          stored.flow.claim(
            { provider: 'google', stateHash: deadlineStateHash, browserBindingHash },
            checkedAt,
          ),
          stored.version,
        );
        // The deadline ends while the last statement runs.
        leftMs = 0;
        return saved;
      });
    await expect(claim()).rejects.toBeInstanceOf(RequestDeadlineExceeded);
    const phase = async (): Promise<string | undefined> =>
      runner.run(
        async (scope) =>
          (await new DrizzleFederatedSignInFlowRepository(scope).findByStateHash(deadlineStateHash))
            ?.flow.snapshot.phase.kind,
      );
    // Rolled back: the flow is still open, and a retry within its deadline claims it.
    expect(await phase()).toBe('open');
    leftMs = 5_000;
    const retried = social.run(async (store) => {
      const stored = await store.findByStateHash(deadlineStateHash);
      if (stored === null) throw new Error('Missing flow.');
      return store.save(
        stored.flow.claim(
          { provider: 'google', stateHash: deadlineStateHash, browserBindingHash },
          checkedAt,
        ),
        stored.version,
      );
    });
    expect(await retried).toBe(true);
    expect(await phase()).toBe('claimed');
  });

  it('releases a connection that arrives after the deadline without running the stage', async () => {
    const single = new pg.Pool({ connectionString: appUrl, max: 1 });
    const held = await single.connect();
    try {
      const work = vi.fn(() => Promise.resolve('ran'));
      const social = new SystemSocialFlowUnitOfWork(
        new SystemTransactionRunner(single),
        () => Promise.resolve(true),
        () => 150,
      );
      const staged = social.run(work);
      await expect(staged).rejects.toBeInstanceOf(RequestDeadlineExceeded);
      held.release();
      // The connection the stage waited for arrives late and is released unused.
      await vi.waitFor(() => {
        expect(single.idleCount).toBe(1);
      });
      expect(work).not.toHaveBeenCalled();
    } finally {
      await single.end();
    }
  });

  it('requires a verified locked account and an approving transaction-bound policy', async () => {
    let called = 0;
    const social = new SystemSocialFlowUnitOfWork(runner, (scope, candidate, authority) => {
      expect(scope.kind).toBe('system');
      expect(candidate).toBe(userId);
      expect(authority).toEqual(connection);
      called += 1;
      return Promise.resolve(false);
    });
    expect(await social.run((store) => store.isEligible(userId, connection))).toBe(false);
    expect(called).toBe(0);
    await runner.run((scope) =>
      scope.client.query('update users set email_verified_at = now() where id = $1', [userId]),
    );
    expect(await social.run((store) => store.isEligible(userId, connection))).toBe(false);
    expect(called).toBe(1);
    const allowed = new SystemSocialFlowUnitOfWork(runner, () => Promise.resolve(true));
    expect(await allowed.run((store) => store.isEligible(userId, connection))).toBe(true);
    expect(await allowed.run((store) => store.isEligible(anotherUserId, connection))).toBe(false);
    const unavailable = new SystemSocialFlowUnitOfWork(runner, () =>
      Promise.reject(new Error('Policy unavailable.')),
    );
    await expect(unavailable.run((store) => store.isEligible(userId, connection))).rejects.toThrow(
      'Policy unavailable.',
    );
  });

  it('sweeps only expired federation rows in bounded batches and skips locked rows', async () => {
    const expired = [0, 1, 2].map((index) => ({
      flowId: `01938f6e-0000-7000-8000-00000000013${String(index)}`,
      markerId: `01938f6e-0000-7000-8000-00000000014${String(index)}`,
      hash: createHash('sha256')
        .update(`expiry fixture ${String(index)}`)
        .digest('hex'),
      issuedAt: new Date(index * 1_000),
    }));
    const liveFlowId = '01938f6e-0000-7000-8000-000000000150';
    const liveStateHash = createHash('sha256').update('live federation flow fixture').digest('hex');
    const guard = new DrizzleSamlAssertionReplayGuard(runner);
    const retainedConnection = { ...saml, connectionId: 'retention-margin-test' };
    const retainedKey = 'assertion recently expired at the provider';
    const retainedKeyHash = createHash('sha256').update(retainedKey).digest('hex');
    const assertionExpiry = new Date(Date.now() - 1_000);
    expect(await guard.claim(retainedConnection, retainedKey, assertionExpiry)).toBe(true);
    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      for (const fixture of expired) {
        await flows.insert(
          FederatedSignInFlow.issue(
            {
              id: fixture.flowId,
              connection,
              stateHash: fixture.hash,
              browserBindingHash,
              persistent: false,
            },
            fixture.issuedAt,
          ),
        );
      }
      await flows.insert(
        FederatedSignInFlow.issue(
          {
            id: liveFlowId,
            connection,
            stateHash: liveStateHash,
            browserBindingHash,
            persistent: false,
          },
          new Date(),
        ),
      );
      await scope.db.insert(samlAssertionReplays).values(
        expired.map((fixture, index) => ({
          id: fixture.markerId,
          organizationId: index === 1 ? anotherOrganizationId : organizationId,
          connectionId: 'old-directory',
          keyHash: fixture.hash,
          expiresAt: fixture.issuedAt,
        })),
      );
    });

    const [oldest, next, last] = expired;
    if (oldest === undefined || next === undefined || last === undefined) {
      throw new Error('Federation expiry needs three ordered fixtures.');
    }
    const flowIds = [oldest.flowId, next.flowId, last.flowId, liveFlowId];
    const markerHashes = [oldest.hash, next.hash, last.hash, retainedKeyHash];
    let markLocked = (): void => {
      throw new Error('The lock barrier is not initialized.');
    };
    let releaseLock = (): void => {
      throw new Error('The release barrier is not initialized.');
    };
    const locked = new Promise<void>((resolve) => {
      markLocked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const holding = runner.run(async ({ client }) => {
      await client.query('select id from federated_sign_in_flows where id = $1 for update', [
        oldest.flowId,
      ]);
      await client.query('select id from saml_assertion_replays where id = $1 for update', [
        oldest.markerId,
      ]);
      markLocked();
      await release;
    });
    const work = new SystemExpiredFederationUnitOfWork(runner);
    const retained = () =>
      runner.run(async ({ db }) => {
        const flows = await db
          .select({ id: federatedSignInFlows.id })
          .from(federatedSignInFlows)
          .where(inArray(federatedSignInFlows.id, flowIds))
          .orderBy(federatedSignInFlows.id);
        const markers = await db
          .select({ hash: samlAssertionReplays.keyHash })
          .from(samlAssertionReplays)
          .where(inArray(samlAssertionReplays.keyHash, markerHashes))
          .orderBy(samlAssertionReplays.keyHash);
        return { flows: flows.map(({ id }) => id), markers: markers.map(({ hash }) => hash) };
      });

    try {
      await Promise.race([locked, holding]);
      await expect(work.deleteBatch(1)).resolves.toEqual({ flows: 1, assertions: 1 });
      expect(await retained()).toEqual({
        flows: [oldest.flowId, last.flowId, liveFlowId],
        markers: [oldest.hash, last.hash, retainedKeyHash].sort(),
      });
    } finally {
      releaseLock();
      await holding;
    }

    await work.deleteBatch(100);
    expect(await retained()).toEqual({ flows: [liveFlowId], markers: [retainedKeyHash] });
    await expect(guard.claim(retainedConnection, retainedKey, assertionExpiry)).resolves.toBe(
      false,
    );
  });

  it('shares the flow limit of a sweep between the federated and the desktop approval flows', async () => {
    const federated = [0, 1].map((index) => ({
      id: `01938f6e-0000-7000-8000-00000000016${String(index)}`,
      hash: createHash('sha256')
        .update(`shared budget federated ${String(index)}`)
        .digest('hex'),
    }));
    const desktop = [0, 1].map((index) => ({
      id: `01938f6e-0000-7000-8000-00000000017${String(index)}`,
      hash: createHash('sha256')
        .update(`shared budget desktop ${String(index)}`)
        .digest('hex'),
    }));
    const markerHash = createHash('sha256').update('shared budget marker').digest('hex');
    await runner.run(async (scope) => {
      const flows = new DrizzleFederatedSignInFlowRepository(scope);
      for (const fixture of federated) {
        await flows.insert(
          FederatedSignInFlow.issue(
            {
              id: fixture.id,
              connection,
              stateHash: fixture.hash,
              browserBindingHash,
              persistent: false,
            },
            new Date(0),
          ),
        );
      }
      for (const fixture of desktop) {
        await scope.client.query(
          `insert into desktop_handoff_sso_flows
            (id, user_id, session_id, state_hash, state, code_challenge, epoch, expires_at)
            values ($1, $2, $1, $3, '{}', $4, 1, now() - interval '1 minute')`,
          [fixture.id, userId, fixture.hash, 'A'.repeat(43)],
        );
      }
      await scope.db.insert(samlAssertionReplays).values({
        id: '01938f6e-0000-7000-8000-000000000180',
        organizationId,
        connectionId: 'shared-budget',
        keyHash: markerHash,
        expiresAt: new Date(0),
      });
    });
    const work = new SystemExpiredFederationUnitOfWork(runner);
    const kept = () =>
      runner.run(async ({ client }) => ({
        federated: (
          await client.query('select id from federated_sign_in_flows where id = any($1::uuid[])', [
            federated.map(({ id }) => id),
          ])
        ).rows.length,
        desktop: (
          await client.query(
            'select id from desktop_handoff_sso_flows where id = any($1::uuid[])',
            [desktop.map(({ id }) => id)],
          )
        ).rows.length,
      }));

    // Three flows at most, the federated first; the markers keep their own allowance.
    await expect(work.deleteBatch(3)).resolves.toEqual({ flows: 3, assertions: 1 });
    expect(await kept()).toEqual({ federated: 0, desktop: 1 });
    await expect(work.deleteBatch(3)).resolves.toEqual({ flows: 1, assertions: 0 });
    expect(await kept()).toEqual({ federated: 0, desktop: 0 });
  });
});
