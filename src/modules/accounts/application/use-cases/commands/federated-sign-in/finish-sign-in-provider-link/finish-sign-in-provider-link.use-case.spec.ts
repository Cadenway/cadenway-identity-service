import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import {
  FakeAccountSessions,
  FakeDeviceReader,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import { InMemorySignInProviders } from '../../../../models/federated-sign-in/sign-in-providers.fixture.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import { FinishSignInProviderLink } from './finish-sign-in-provider-link.use-case.js';

const github = { provider: 'github', issuer: 'https://github.com' } as const;
const microsoft = {
  provider: 'microsoft',
  issuer: 'https://login.microsoftonline.com/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/v2.0',
} as const;
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const client = { ipAddress: '192.0.2.14', userAgent: null };

type Response =
  | { readonly kind: 'verified'; readonly subject: string; readonly accountLabel: string | null }
  | { readonly kind: 'denied' }
  | { readonly kind: 'failed' };

function fixture(connection: typeof github | typeof microsoft = github) {
  const clock = new FixedClock('2026-11-21T12:00:00Z');
  const accounts = new InMemoryAccounts();
  const camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:x');
  const theo = accounts.seedUser('theo.bernard@ateliernord.fr', true, 'hashed:y');
  const sessions = new FakeAccountSessions(clock);
  sessions.seed('session-1', camille.id, null);
  sessions.seed('session-2', camille.id, null);
  const providers = new InMemorySignInProviders(accounts, () => clock.now());
  let enabled = true;
  /** The application the deployment configures for the provider now. */
  let configuredClientId = `atelier-nord-${connection.provider}-app`;
  const catalog: SocialProviderCatalog = {
    find: (name) =>
      enabled && name === connection.provider
        ? {
            connection,
            clientId: configuredClientId,
            authorizationUrl: () => new URL('https://github.com/login/oauth/authorize'),
            verify: () => Promise.reject(new Error('Not called at the finish.')),
          }
        : null,
  };
  const finish = new FinishSignInProviderLink(
    providers,
    sessions,
    catalog,
    { digest },
    clock,
    new FakeDeviceReader(),
  );
  /**
   * Stores the receipt the callback issued for a flow Camille started in `session-1`, with the
   * application that verified its identity (the configured one by default).
   */
  const callback = (
    response: Response,
    receipt = 'receipt',
    verifiedClientId: string | null = configuredClientId,
  ): void => {
    const claimed = FederatedSignInFlow.issue(
      {
        id: `flow-${receipt}`,
        connection,
        stateHash: digest(`state-${receipt}`),
        browserBindingHash: digest(`browser-${receipt}`),
        persistent: false,
        link: { userId: camille.id, sessionId: 'session-1' },
      },
      clock.now(),
    ).claim(
      {
        provider: connection.provider,
        stateHash: digest(`state-${receipt}`),
        browserBindingHash: digest(`browser-${receipt}`),
      },
      clock.now(),
    );
    providers.seedFlow(
      claimed.completeLink(
        response.kind === 'verified'
          ? {
              kind: 'verified',
              proof: {
                connection,
                subject: response.subject,
                accountLabel: response.accountLabel,
              },
            }
          : response,
        digest(receipt),
        clock.now(),
      ),
      response.kind === 'verified' ? verifiedClientId : null,
    );
  };
  const input = {
    actorUserId: camille.id,
    userId: camille.id,
    sessionId: 'session-1',
    receipt: 'receipt',
    client,
  };
  return {
    finish,
    input,
    camille,
    theo,
    accounts,
    providers,
    callback,
    clock,
    disable: () => {
      enabled = false;
    },
    configure: (clientId: string): void => {
      configuredClientId = clientId;
    },
  };
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AccountRefusal);
  return (error as AccountRefusal).refusal;
}

describe('FinishSignInProviderLink', () => {
  it('links the verified identity without comparing addresses, at the next version, with its event', async () => {
    const f = fixture();
    f.callback({ kind: 'verified', subject: '482', accountLabel: '@cmartin' });
    await expect(f.finish.execute(f.input)).resolves.toEqual({
      provider: 'github',
      accountLabel: '@cmartin',
      enabled: true,
      linkedAt: f.clock.now(),
      lastUsedAt: null,
    });
    expect(f.providers.state.links).toMatchObject([
      {
        userId: f.camille.id,
        identity: { ...github, subject: '482' },
        clientId: 'atelier-nord-github-app',
        status: 'active',
      },
    ]);
    expect(f.accounts.state.users.get(f.camille.id)?.version).toBe(f.camille.version + 1);
    expect(f.providers.state.events).toMatchObject([
      {
        name: 'user.sign-in-provider-linked.v1',
        user: { id: f.camille.id, version: f.camille.version + 1 },
        change: { provider: 'github', accountLabel: '@cmartin' },
        client: { ipAddress: '192.0.2.14' },
      },
    ]);
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-link-expired',
    });
  });

  it('refuses an identity linked to another account, never merging, and consumes the receipt', async () => {
    const f = fixture();
    f.providers.seedLink(f.theo.id, { ...github, subject: '482' });
    f.callback({ kind: 'verified', subject: '482', accountLabel: '@cmartin' });
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-account-linked-elsewhere',
      provider: 'github',
    });
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-link-expired',
    });
    expect(f.providers.state.links).toHaveLength(1);
    expect(f.providers.state.events).toEqual([]);
    expect(f.accounts.state.users.get(f.camille.id)?.version).toBe(f.camille.version);
  });

  it('refuses a second link of the same provider for the account', async () => {
    const f = fixture();
    f.providers.seedLink(f.camille.id, { ...github, subject: '481' });
    f.callback({ kind: 'verified', subject: '482', accountLabel: '@cmartin' });
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-already-linked',
      provider: 'github',
    });
  });

  it.each([
    [{ kind: 'denied' } as const, 'provider-link-cancelled'],
    [{ kind: 'failed' } as const, 'provider-link-failed'],
  ])('reports the outcome recorded at the callback (%o)', async (response, reason) => {
    const f = fixture();
    f.callback(response);
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason,
      provider: 'github',
    });
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-link-expired',
    });
    expect(f.providers.state.links).toEqual([]);
  });

  it('refuses a provider that is no longer configured', async () => {
    const f = fixture();
    f.callback({ kind: 'verified', subject: '482', accountLabel: null });
    f.disable();
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-not-enabled',
      provider: 'github',
    });
  });

  it('refuses without consuming a receipt of another session, an expired or an unknown one', async () => {
    const f = fixture();
    f.callback({ kind: 'verified', subject: '482', accountLabel: null });
    await expect(
      refusal(f.finish.execute({ ...f.input, sessionId: 'session-2' })),
    ).resolves.toEqual({ reason: 'provider-link-expired' });
    await expect(refusal(f.finish.execute({ ...f.input, receipt: 'unknown' }))).resolves.toEqual({
      reason: 'provider-link-expired',
    });
    await expect(f.finish.execute(f.input)).resolves.toMatchObject({ provider: 'github' });

    const late = fixture();
    late.callback({ kind: 'verified', subject: '482', accountLabel: null });
    late.clock.advance(120_000);
    await expect(refusal(late.finish.execute(late.input))).resolves.toEqual({
      reason: 'provider-link-expired',
    });
  });

  it('checks the account and the session of the request first', async () => {
    const f = fixture();
    f.callback({ kind: 'verified', subject: '482', accountLabel: null });
    await expect(
      refusal(f.finish.execute({ ...f.input, actorUserId: f.theo.id })),
    ).resolves.toEqual({ reason: 'user-not-found' });
    await expect(
      refusal(f.finish.execute({ ...f.input, sessionId: 'unknown-session' })),
    ).resolves.toEqual({ reason: 'session-not-found' });
  });

  it('links again an identity whose previous link was removed', async () => {
    const f = fixture();
    const previous = f.providers.seedLink(f.theo.id, { ...github, subject: '482' });
    f.providers.state.links[0] = { ...previous, status: 'revoked' };
    f.callback({ kind: 'verified', subject: '482', accountLabel: '@cmartin' });
    await expect(f.finish.execute(f.input)).resolves.toMatchObject({ provider: 'github' });
    expect(f.providers.state.links).toMatchObject([
      { userId: f.camille.id, status: 'active', accountLabel: '@cmartin' },
    ]);
    expect(f.providers.state.links.map(({ id }) => id)).not.toContain(previous.id);
  });
});

describe('FinishSignInProviderLink application of the link', () => {
  it('records the application that verified a GitHub receipt, or the configured one without it', async () => {
    const f = fixture();
    f.callback({ kind: 'verified', subject: '482', accountLabel: null }, 'receipt', 'old-app');
    // GitHub gives one user id whatever the application: a replaced one does not refuse the link.
    f.configure('new-app');
    await expect(f.finish.execute(f.input)).resolves.toMatchObject({ provider: 'github' });
    expect(f.providers.state.links).toMatchObject([{ clientId: 'old-app' }]);

    const g = fixture();
    g.callback({ kind: 'verified', subject: '483', accountLabel: null }, 'receipt', null);
    await expect(g.finish.execute(g.input)).resolves.toMatchObject({ provider: 'github' });
    expect(g.providers.state.links).toMatchObject([{ clientId: 'atelier-nord-github-app' }]);
  });
});

describe('FinishSignInProviderLink with Microsoft', () => {
  it('links through the application that verified the receipt and records it', async () => {
    const f = fixture(microsoft);
    f.callback({ kind: 'verified', subject: 'ms-482', accountLabel: 'camille@ateliernord.fr' });
    await expect(f.finish.execute(f.input)).resolves.toMatchObject({
      provider: 'microsoft',
      enabled: true,
    });
    expect(f.providers.state.links).toMatchObject([
      { identity: { ...microsoft, subject: 'ms-482' }, clientId: 'atelier-nord-microsoft-app' },
    ]);
  });

  it('refuses a receipt verified through an application replaced before the finish', async () => {
    const f = fixture(microsoft);
    f.callback({ kind: 'verified', subject: 'ms-482', accountLabel: null });
    // The tenant's application registration is replaced between the callback and the finish.
    f.configure('atelier-nord-microsoft-app-2');
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-link-failed',
      provider: 'microsoft',
    });
    expect(f.providers.state.links).toEqual([]);
    expect(f.providers.state.events).toEqual([]);
    // The receipt is consumed: the person starts the link again through the new application.
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-link-expired',
    });
  });

  it('refuses a receipt that names no application, as one of the previous release', async () => {
    const f = fixture(microsoft);
    f.callback({ kind: 'verified', subject: 'ms-482', accountLabel: null }, 'receipt', null);
    await expect(refusal(f.finish.execute(f.input))).resolves.toEqual({
      reason: 'provider-link-failed',
      provider: 'microsoft',
    });
    expect(f.providers.state.links).toEqual([]);
  });
});
