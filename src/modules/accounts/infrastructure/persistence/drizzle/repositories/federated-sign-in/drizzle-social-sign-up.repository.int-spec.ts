import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AccountEvents } from '../../../../../application/ports/outbound/messaging/accounts/account-events.port.js';
import type { SocialSignUpProvisionInput } from '../../../../../application/models/federated-sign-in/social-sign-up-provision.model.js';
import { DrizzleSocialSignUpProvisioner } from './drizzle-social-sign-up.repository.js';

const composeFile = fileURLToPath(
  new URL('../../../../../../../../compose.dev.yaml', import.meta.url),
);
const migrations = fileURLToPath(new URL('../../../../../../../../migrations', import.meta.url));
const project = `identity-social-sign-up-${String(process.pid)}`;

function compose(...args: string[]): string {
  return execFileSync(
    'docker',
    ['compose', '--project-name', project, '--file', composeFile, ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, DEV_POSTGRES_PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

describe('social sign-up provisioning', () => {
  let pool: pg.Pool | undefined;
  let runner: SystemTransactionRunner;
  const signedUp = vi.fn(() => Promise.resolve());
  const verified = vi.fn(() => Promise.resolve());
  const events = {
    userSignedUp: signedUp,
    userEmailVerified: verified,
  } as unknown as AccountEvents;

  function input(subject: string, email: string): SocialSignUpProvisionInput {
    return {
      identity: { provider: 'github', issuer: 'https://github.com', subject },
      clientId: 'github-application',
      email,
      name: 'Camille Martin',
      language: 'fr',
      now: new Date('2026-11-21T12:00:00Z'),
      accountLabel: '@camille',
    };
  }

  beforeAll(async () => {
    compose('up', '--detach', '--wait', '--wait-timeout', '120', '--pull', 'never', 'postgres');
    const port = compose('port', 'postgres', '5432').trim().split(':').at(-1);
    if (port === undefined) throw new Error('PostgreSQL has no test port.');
    const migrator = new pg.Pool({
      connectionString: `postgres://identity_migrator:identity_migrator@127.0.0.1:${port}/identity`,
    });
    try {
      await migrate(drizzle({ client: migrator }), { migrationsFolder: migrations });
    } finally {
      await migrator.end();
    }
    pool = new pg.Pool({
      connectionString: `postgres://identity_app:identity_app@127.0.0.1:${port}/identity`,
    });
    runner = new SystemTransactionRunner(pool);
  });

  afterAll(async () => {
    try {
      await pool?.end();
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('creates a verified passwordless user and durable GitHub link', async () => {
    const result = await runner.run((scope) =>
      new DrizzleSocialSignUpProvisioner(scope, events).provision(
        input('fresh', ' CAMILLE@example.test '),
      ),
    );
    expect(result).toMatchObject({ status: 'active', clientId: 'github-application' });
    await runner.run(async ({ client }) => {
      const { rows } = await client.query(
        `select u.email, u.email_verified_at, u.version, l.client_id, l.account_label,
          (select count(*)::int from password_credentials p where p.user_id = u.id) as credentials
         from users u join federated_account_links l on l.user_id = u.id where u.id = $1`,
        [result?.userId],
      );
      expect(rows).toEqual([
        {
          email: 'camille@example.test',
          email_verified_at: new Date('2026-11-21T12:00:00Z'),
          version: 2,
          client_id: 'github-application',
          account_label: '@camille',
          credentials: 0,
        },
      ]);
    });
    expect(signedUp).toHaveBeenCalledOnce();
    expect(verified).toHaveBeenCalledOnce();
  });

  it('refuses existing email or provider identity and preserves the original account', async () => {
    expect(
      await runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, events).provision(
          input('another', 'CAMILLE@example.test'),
        ),
      ),
    ).toBeNull();
    expect(
      await runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, events).provision(
          input('fresh', 'other@example.test'),
        ),
      ),
    ).toBeNull();
    await runner.run(async ({ client }) => {
      const { rows } = await client.query('select count(*)::int as count from users');
      expect(rows).toEqual([{ count: 1 }]);
    });
  });

  it('rolls back the account and link when writing an event fails', async () => {
    const failing = {
      userSignedUp: () => Promise.reject(new Error('Outbox unavailable')),
      userEmailVerified: verified,
    } as unknown as AccountEvents;
    await expect(
      runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, failing).provision(
          input('rollback', 'rollback@example.test'),
        ),
      ),
    ).rejects.toThrow('Outbox unavailable');
    await runner.run(async ({ client }) => {
      const { rows } = await client.query(
        `select (select count(*)::int from users where email = $1) as users,
                (select count(*)::int from federated_account_links where subject = $2) as links`,
        ['rollback@example.test', 'rollback'],
      );
      expect(rows[0]).toEqual({ users: 0, links: 0 });
    });
  });

  it('serializes competing sign-ups for the same normalized email', async () => {
    const attempts = await Promise.all([
      runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, events).provision(
          input('first', 'race@example.test'),
        ),
      ),
      runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, events).provision(
          input('second', 'RACE@example.test'),
        ),
      ),
    ]);
    expect(attempts.filter((result) => result !== null)).toHaveLength(1);
    await runner.run(async ({ client }) => {
      const { rows } = await client.query(
        `select count(*)::int as count from users u
         join federated_account_links l on l.user_id = u.id where u.email = $1`,
        ['race@example.test'],
      );
      expect(rows).toEqual([{ count: 1 }]);
    });
  });

  it('leaves one account when the same GitHub identity races on different addresses', async () => {
    const attempts = await Promise.allSettled([
      runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, events).provision(
          input('same-provider-subject', 'race-one@example.test'),
        ),
      ),
      runner.run((scope) =>
        new DrizzleSocialSignUpProvisioner(scope, events).provision(
          input('same-provider-subject', 'race-two@example.test'),
        ),
      ),
    ]);
    expect(
      attempts.filter((result) => result.status === 'fulfilled' && result.value !== null),
    ).toHaveLength(1);
    await runner.run(async ({ client }) => {
      const { rows } = await client.query(
        `select (select count(*)::int from users where email in ($1, $2)) as users,
                (select count(*)::int from federated_account_links where subject = $3) as links`,
        ['race-one@example.test', 'race-two@example.test', 'same-provider-subject'],
      );
      expect(rows[0]).toEqual({ users: 1, links: 1 });
    });
  });
});
