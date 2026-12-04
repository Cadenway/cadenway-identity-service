import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OneTimeCode } from '../../../../../domain/aggregates/one-time-codes/one-time-code.aggregate.js';
import { DrizzleOneTimeCodeRepository } from './drizzle-one-time-code.repository.js';

const composeFile = fileURLToPath(
  new URL('../../../../../../../../compose.dev.yaml', import.meta.url),
);
const migrations = fileURLToPath(new URL('../../../../../../../../migrations', import.meta.url));
const project = `identity-reauthentication-code-${String(process.pid)}`;
const userId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const sessionId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const now = new Date('2026-11-21T12:00:00Z');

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

describe('one-time code persistence', () => {
  let pool: pg.Pool | undefined;
  let runner: SystemTransactionRunner;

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
    await runner.run(async ({ client }) => {
      await client.query('insert into users (id, email, name) values ($1, $2, $3)', [
        userId,
        'camille@example.test',
        'Camille Martin',
      ]);
    });
  });

  afterAll(async () => {
    try {
      await pool?.end();
    } finally {
      compose('down', '--volumes', '--remove-orphans');
    }
  });

  it('stores the session of a reauthentication code and replaces the previous current code', async () => {
    await runner.run(async ({ db }) => {
      const codes = new DrizzleOneTimeCodeRepository(db);
      const first = await codes.insert(
        OneTimeCode.issue(userId, 'reauthentication', 'first-hash', now, sessionId),
      );
      expect(first.snapshot.sessionId).toBe(sessionId);
      expect((await codes.findCurrent(userId, 'reauthentication'))?.snapshot.sessionId).toBe(
        sessionId,
      );

      await codes.replaceCurrent(userId, 'reauthentication', now);
      const second = await codes.insert(
        OneTimeCode.issue(
          userId,
          'reauthentication',
          'second-hash',
          now,
          '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31',
        ),
      );
      expect((await codes.findCurrent(userId, 'reauthentication'))?.id).toBe(second.id);
      expect(await codes.endedWithHash(userId, 'reauthentication', 'first-hash')).toBe(true);
    });
  });

  it('keeps existing codes without a session', async () => {
    await runner.run(async ({ db }) => {
      const codes = new DrizzleOneTimeCodeRepository(db);
      const code = await codes.insert(OneTimeCode.issue(userId, 'sign-in', 'sign-in-hash', now));
      expect(code.snapshot.sessionId).toBeNull();
      expect((await codes.findCurrent(userId, 'sign-in'))?.snapshot.sessionId).toBeNull();
    });
  });
});
