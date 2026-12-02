import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  FakeAccountSessions,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import { InMemorySignInProviders } from '../../../../models/federated-sign-in/sign-in-providers.fixture.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import { StartSignInProviderLink } from './start-sign-in-provider-link.use-case.js';

const github = { provider: 'github', issuer: 'https://github.com' } as const;

function fixture(options: { readonly credentials?: boolean } = {}) {
  const clock = new FixedClock('2026-11-21T12:00:00Z');
  const accounts = new InMemoryAccounts();
  const camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:x');
  const sessions = new FakeAccountSessions(clock);
  sessions.seed('session-recent', camille.id, clock.now());
  sessions.seed('session-stale', camille.id, null);
  const providers = new InMemorySignInProviders(accounts, () => clock.now());
  const credentials: SocialFlowCredentials = {
    issue: () => ({ state: 'opaque-state', browserBinding: 'opaque-browser' }),
    receipt: () => 'opaque-receipt',
    digest: (value) => createHash('sha256').update(value).digest('hex'),
    providerSecrets: () => ({ pkceVerifier: 'verifier', pkceChallenge: 'challenge', nonce: 'n' }),
  };
  const provider = {
    connection: github,
    clientId: 'atelier-nord-github-app',
    authorizationUrl: () => new URL('https://github.com/login/oauth/authorize?state=opaque-state'),
    verify: () => Promise.reject(new Error('Not called at the start.')),
  };
  const start = new StartSignInProviderLink(
    providers,
    sessions,
    { find: (name) => (name === 'github' ? provider : null) },
    options.credentials === false ? null : credentials,
    clock,
  );
  const input = {
    actorUserId: camille.id,
    userId: camille.id,
    sessionId: 'session-recent',
    provider: 'github',
  } as const;
  return { start, input, camille, providers };
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AccountRefusal);
  return (error as AccountRefusal).refusal;
}

describe('StartSignInProviderLink', () => {
  it('stores a flow of intent link bound to the account and the session, with digests only', async () => {
    const f = fixture();
    await expect(f.start.execute(f.input)).resolves.toEqual({
      kind: 'started',
      authorizationUrl: 'https://github.com/login/oauth/authorize?state=opaque-state',
      browserBinding: 'opaque-browser',
      expiresAt: new Date('2026-11-21T12:10:00Z'),
    });
    const [stored] = f.providers.state.flows;
    expect(stored?.flow.intent).toBe('link');
    expect(stored?.flow.snapshot).toMatchObject({
      connection: github,
      persistent: false,
      link: { userId: f.camille.id, sessionId: 'session-recent' },
      phase: { kind: 'open' },
    });
    expect(JSON.stringify(stored?.flow.snapshot)).not.toContain('opaque-');
  });

  it('checks the account, the session, the provider, an existing link, then recent authentication', async () => {
    const f = fixture();
    await expect(refusal(f.start.execute({ ...f.input, userId: 'another' }))).resolves.toEqual({
      reason: 'user-not-found',
    });
    await expect(
      refusal(f.start.execute({ ...f.input, sessionId: 'unknown-session' })),
    ).resolves.toEqual({ reason: 'session-not-found' });
    await expect(
      refusal(f.start.execute({ ...f.input, provider: 'gitlab', sessionId: 'session-stale' })),
    ).resolves.toEqual({ reason: 'provider-not-enabled', provider: 'gitlab' });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    await expect(
      refusal(f.start.execute({ ...f.input, sessionId: 'session-stale' })),
    ).resolves.toEqual({ reason: 'provider-already-linked', provider: 'github' });
    expect(f.providers.state.flows).toHaveLength(0);
  });

  it('requires a recent authentication of the session', async () => {
    const f = fixture();
    await expect(
      refusal(f.start.execute({ ...f.input, sessionId: 'session-stale' })),
    ).resolves.toEqual({ reason: 'reauthentication-required', methods: ['password'] });
    expect(f.providers.state.flows).toHaveLength(0);
  });

  it('answers a provider without flow credentials as not enabled', async () => {
    const f = fixture({ credentials: false });
    await expect(refusal(f.start.execute(f.input))).resolves.toEqual({
      reason: 'provider-not-enabled',
      provider: 'github',
    });
  });
});
