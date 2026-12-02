import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { SocialSignInProviderError } from '../../../../../domain/errors/federated-sign-in/social-sign-in-provider.error.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SocialFlowStore } from '../../../../ports/outbound/transactions/federation/social-flow-store.port.js';
import type { SocialFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import { StartSocialSignIn } from '../start-social-sign-in/start-social-sign-in.use-case.js';
import { CompleteSocialSignIn } from './complete-social-sign-in.use-case.js';

function fixture() {
  let flow: FederatedSignInFlow | null = null;
  let version = 0;
  let tail: Promise<void> = Promise.resolve();
  let completedTransactions = 0;
  const labels: (string | null)[] = [];
  const connection = { provider: 'google' as const, issuer: 'https://issuer.example' };
  const credentials: SocialFlowCredentials = {
    issue: () => ({ state: 'opaque-state', browserBinding: 'opaque-browser' }),
    receipt: () => 'opaque-receipt',
    digest: (value) => createHash('sha256').update(value).digest('hex'),
    providerSecrets: () => ({
      pkceVerifier: 'verifier',
      pkceChallenge: 'challenge',
      nonce: 'nonce',
    }),
  };
  const link = {
    id: 'link-id',
    userId: 'user-id',
    identity: { ...connection, subject: 'subject' },
    status: 'active' as const,
  };
  const isEligible = vi.fn(() => Promise.resolve(true));
  const findLink = vi.fn((): Promise<typeof link | null> => Promise.resolve(link));
  const store: SocialFlowStore = {
    nextFlowId: () => Promise.resolve('flow-id'),
    insert: (next) => {
      flow = next;
      version = 1;
      return Promise.resolve();
    },
    findByStateHash: (hash) =>
      Promise.resolve(flow !== null && flow.snapshot.stateHash === hash ? { flow, version } : null),
    save: (next, expected, label) => {
      if (version !== expected) return Promise.resolve(false);
      if (label !== undefined) labels.push(label);
      flow = next;
      version += 1;
      return Promise.resolve(true);
    },
    findLink,
    isEligible,
  };
  const work: SocialFlowUnitOfWork = {
    run: async (operation) => {
      const previous = tail;
      let release: () => void = () => {
        throw new Error('The transaction lock was not initialized.');
      };
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await operation(store);
      } finally {
        completedTransactions += 1;
        release();
      }
    },
  };
  const verify = vi.fn(() => {
    expect(completedTransactions).toBeGreaterThanOrEqual(2);
    return Promise.resolve({ connection, subject: 'subject' });
  });
  const provider = {
    connection,
    authorizationUrl: () => new URL('https://issuer.example/authorize'),
    verify,
  };
  const providers = { find: () => provider };
  const clock = { now: () => new Date('2026-11-21T12:00:00Z') };
  const start = new StartSocialSignIn(providers, credentials, clock, work);
  const complete = new CompleteSocialSignIn(providers, credentials, clock, work);
  const callback = {
    provider: 'google' as const,
    state: 'opaque-state',
    browserBinding: 'opaque-browser',
    response: { outcome: 'authorized' as const, code: 'provider-code' },
  };
  return {
    start,
    complete,
    callback,
    credentials,
    verify,
    isEligible,
    findLink,
    current: () => flow,
    labels,
    /** The callback once `SOCIAL_SIGN_IN_CONFIG` was emptied, as the composition builds it. */
    unconfigured: new CompleteSocialSignIn(
      { find: () => null },
      {
        ...credentials,
        providerSecrets: () => {
          throw new Error('Social sign-in is not configured.');
        },
      },
      clock,
      work,
    ),
    /** Stores an open flow of intent `link`, as the link start does. */
    startLink: () =>
      store.insert(
        FederatedSignInFlow.issue(
          {
            id: 'link-flow-id',
            connection,
            stateHash: credentials.digest('opaque-state'),
            browserBindingHash: credentials.digest('opaque-browser'),
            persistent: false,
            link: { userId: 'user-id', sessionId: 'session-id' },
          },
          clock.now(),
        ),
      ),
  };
}

describe('social sign-in flow', () => {
  it('stores only digests, claims before provider I/O and issues exactly one receipt under concurrency', async () => {
    const f = fixture();
    const started = await f.start.execute({ provider: 'google', rememberMe: true });
    expect(started.kind).toBe('started');
    expect(f.current()?.snapshot.id).toBe('flow-id');
    expect(JSON.stringify(f.current()?.snapshot)).not.toContain('opaque-state');
    expect(JSON.stringify(f.current()?.snapshot)).not.toContain('opaque-browser');
    const results = await Promise.all([
      f.complete.execute(f.callback),
      f.complete.execute(f.callback),
    ]);
    expect(results.filter((result) => result.kind === 'issued')).toHaveLength(1);
    expect(results.filter((result) => result.kind === 'refused')).toHaveLength(1);
    expect(f.verify).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.current()?.snapshot)).not.toContain('opaque-receipt');
  });

  it('keeps a denied callback consumed and refuses a later retry', async () => {
    const f = fixture();
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(
      f.complete.execute({
        ...f.callback,
        response: { outcome: 'denied', error: 'access_denied' },
      }),
    ).resolves.toEqual({ kind: 'refused' });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.verify).not.toHaveBeenCalled();
  });

  it('does not consume a valid flow when another browser presents it', async () => {
    const f = fixture();
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(
      f.complete.execute({ ...f.callback, browserBinding: 'other-browser' }),
    ).resolves.toEqual({ kind: 'refused' });
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ kind: 'issued' });
  });

  it('keeps a provider failure opaque and consumes the claimed state', async () => {
    const f = fixture();
    f.verify.mockRejectedValueOnce(new SocialSignInProviderError('unavailable'));
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'unavailable' });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
  });

  it('keeps unavailable credential versions opaque and consumes the claimed state', async () => {
    const f = fixture();
    await f.start.execute({ provider: 'google', rememberMe: false });
    vi.spyOn(f.credentials, 'providerSecrets').mockImplementation(() => {
      throw new Error('sensitive key configuration details');
    });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'unavailable' });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.findLink).not.toHaveBeenCalled();
  });

  it('refuses a disabled account without issuing a continuation', async () => {
    const f = fixture();
    f.isEligible.mockResolvedValue(false);
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
  });

  it('refuses an unlinked subject without matching by email', async () => {
    const f = fixture();
    f.findLink.mockResolvedValue(null);
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.isEligible).not.toHaveBeenCalled();
  });

  it('does not consume a valid flow when a different provider presents it', async () => {
    const f = fixture();
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute({ ...f.callback, provider: 'github' })).resolves.toEqual({
      kind: 'refused',
    });
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ kind: 'issued' });
  });
});

describe('social link callback', () => {
  it('issues a receipt of intent link for a verified identity without an existing link', async () => {
    const f = fixture();
    f.verify.mockResolvedValueOnce({
      connection: { provider: 'google', issuer: 'https://issuer.example' },
      subject: 'subject',
      accountLabel: 'camille.martin@ateliernord.fr',
    } as never);
    await f.startLink();
    await expect(f.complete.execute(f.callback)).resolves.toEqual({
      kind: 'issued',
      receipt: 'opaque-receipt',
      expiresAt: new Date('2026-11-21T12:02:00Z'),
      intent: 'link',
    });
    expect(f.findLink).not.toHaveBeenCalled();
    expect(f.isEligible).not.toHaveBeenCalled();
    expect(f.current()?.snapshot.phase).toMatchObject({
      continuation: {
        outcome: { kind: 'verified', accountLabel: 'camille.martin@ateliernord.fr' },
      },
    });
  });

  it('records a provider denial on a receipt of intent link', async () => {
    const f = fixture();
    await f.startLink();
    await expect(
      f.complete.execute({
        ...f.callback,
        response: { outcome: 'denied', error: 'access_denied' },
      }),
    ).resolves.toMatchObject({ kind: 'issued', intent: 'link' });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.current()?.snapshot.phase).toMatchObject({
      continuation: { outcome: { kind: 'denied' } },
    });
  });

  it.each([new SocialSignInProviderError('refused'), new SocialSignInProviderError('unavailable')])(
    'records a response that does not verify or an unavailable provider as a failure (%s)',
    async (failure) => {
      const f = fixture();
      f.verify.mockRejectedValueOnce(failure);
      await f.startLink();
      await expect(f.complete.execute(f.callback)).resolves.toMatchObject({
        kind: 'issued',
        intent: 'link',
      });
      expect(f.current()?.snapshot.phase).toMatchObject({
        continuation: { outcome: { kind: 'failed' } },
      });
      await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    },
  );

  it('still issues a link receipt recording a failure once the provider is no longer configured', async () => {
    const f = fixture();
    await f.startLink();
    await expect(f.unconfigured.execute(f.callback)).resolves.toMatchObject({
      kind: 'issued',
      intent: 'link',
    });
    expect(f.current()?.snapshot.phase).toMatchObject({
      continuation: { outcome: { kind: 'failed' } },
    });
    expect(f.verify).not.toHaveBeenCalled();
  });

  it('answers a sign-in callback as unavailable once the provider is no longer configured', async () => {
    const f = fixture();
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.unconfigured.execute(f.callback)).resolves.toEqual({ kind: 'unavailable' });
  });

  it('issues a sign-in receipt without an intent, its label stored beside the state', async () => {
    const f = fixture();
    f.verify.mockResolvedValueOnce({
      connection: { provider: 'google', issuer: 'https://issuer.example' },
      subject: 'subject',
      accountLabel: 'camille.martin@ateliernord.fr',
    } as never);
    await f.start.execute({ provider: 'google', rememberMe: false });
    const result = await f.complete.execute(f.callback);
    expect(result).toMatchObject({ kind: 'issued' });
    expect(result).not.toHaveProperty('intent');
    expect(f.labels).toEqual(['camille.martin@ateliernord.fr']);
    expect(JSON.stringify(f.current()?.snapshot)).not.toContain('ateliernord');
  });
});
