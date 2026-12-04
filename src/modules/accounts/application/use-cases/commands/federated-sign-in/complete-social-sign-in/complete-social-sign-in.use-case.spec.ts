import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import { SocialSignInProviderError } from '../../../../../domain/errors/federated-sign-in/social-sign-in-provider.error.js';
import type { LinkedFederatedAccount } from '../../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import type { VerifiedFederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/verified-federated-identity.value-object.js';
import type { SocialFlowCredentials } from '../../../../ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SocialFlowStore } from '../../../../ports/outbound/transactions/federation/social-flow-store.port.js';
import type { SocialFlowUnitOfWork } from '../../../../ports/outbound/transactions/federation/social-flow-unit-of-work.port.js';
import { StartSocialSignIn } from '../start-social-sign-in/start-social-sign-in.use-case.js';
import { CompleteSocialSignIn } from './complete-social-sign-in.use-case.js';

/** The Microsoft tenant of Atelier Nord. */
const microsoft = {
  provider: 'microsoft',
  issuer: 'https://login.microsoftonline.com/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/v2.0',
} as const;

function fixture(
  connection: {
    readonly provider: 'google' | 'github' | 'microsoft';
    readonly issuer: string;
  } = { provider: 'google', issuer: 'https://issuer.example' },
) {
  let flow: FederatedSignInFlow | null = null;
  let version = 0;
  let tail: Promise<void> = Promise.resolve();
  let completedTransactions = 0;
  let signupLanguage: string | undefined;
  const labels: (string | null)[] = [];
  /** The application a link callback recorded beside the state. */
  let clientId: string | undefined;
  /** Draws the opaque receipts, the same one unless a test says otherwise. */
  const receipts = vi.fn(() => 'opaque-receipt');
  const credentials: SocialFlowCredentials = {
    issue: () => ({ state: 'opaque-state', browserBinding: 'opaque-browser' }),
    receipt: receipts,
    digest: (value) => createHash('sha256').update(value).digest('hex'),
    providerSecrets: () => ({
      pkceVerifier: 'verifier',
      pkceChallenge: 'challenge',
      nonce: 'nonce',
    }),
  };
  const link: LinkedFederatedAccount = {
    id: 'link-id',
    userId: 'user-id',
    identity: { ...connection, subject: 'subject' },
    status: 'active' as const,
    clientId: 'atelier-nord-app',
  };
  /** The rows the callback transactions read or locked, in order. */
  const locks: string[] = [];
  const isEligible = vi.fn((): Promise<boolean> => {
    locks.push('account');
    return Promise.resolve(true);
  });
  const readLink = vi.fn((): Promise<LinkedFederatedAccount | null> => {
    locks.push('read link');
    return Promise.resolve(link);
  });
  const findLink = vi.fn((): Promise<LinkedFederatedAccount | null> => {
    locks.push('link');
    return Promise.resolve(link);
  });
  const provisionSignUp = vi.fn((): Promise<LinkedFederatedAccount | null> =>
    Promise.resolve(link),
  );
  /** What the caller still grants the request, in milliseconds; `undefined` outside a request. */
  let remainingMs: number | undefined = 1_800;
  const deadline = { remainingMs: () => remainingMs };
  const store: SocialFlowStore = {
    nextFlowId: () => Promise.resolve('flow-id'),
    insert: (next, language) => {
      flow = next;
      signupLanguage = language;
      version = 1;
      return Promise.resolve();
    },
    findByStateHash: (hash) =>
      Promise.resolve(
        flow !== null && flow.snapshot.stateHash === hash
          ? { flow, version, ...(signupLanguage === undefined ? {} : { signupLanguage }) }
          : null,
      ),
    save: (next, expected, label, verifiedClientId) => {
      if (version !== expected) return Promise.resolve(false);
      if (label !== undefined) labels.push(label);
      if (verifiedClientId !== undefined) clientId = verifiedClientId;
      flow = next;
      version += 1;
      return Promise.resolve(true);
    },
    findLink,
    readLink,
    isEligible,
    provisionSignUp,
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
  const verify = vi.fn<
    (input: { readonly signal: AbortSignal }) => Promise<VerifiedFederatedIdentity>
  >(() => {
    expect(completedTransactions).toBeGreaterThanOrEqual(2);
    return Promise.resolve({ connection, subject: 'subject' });
  });
  const provider = {
    connection,
    clientId: 'atelier-nord-app',
    authorizationUrl: () => new URL('https://issuer.example/authorize'),
    verify,
  };
  const providers = { find: () => provider };
  const clock = { now: () => new Date('2026-11-21T12:00:00Z') };
  const start = new StartSocialSignIn(providers, credentials, clock, work);
  const complete = new CompleteSocialSignIn(providers, credentials, clock, work, deadline);
  const callback = {
    provider: connection.provider,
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
    provisionSignUp,
    findLink,
    readLink,
    locks,
    link,
    setRemainingMs: (value: number | undefined): void => {
      remainingMs = value;
    },
    current: () => flow,
    clientId: () => clientId,
    receipts,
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
      deadline,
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
  it('creates a GitHub sign-up only after the browser-bound flow is claimed', async () => {
    const connection = { provider: 'github', issuer: 'https://github.com' } as const;
    const f = fixture(connection);
    f.verify.mockResolvedValueOnce({
      connection,
      subject: 'subject',
      accountLabel: '@camille',
      registration: { email: 'camille@example.com', name: 'Camille' },
    });
    await f.start.execute({
      provider: 'github',
      rememberMe: false,
      acceptTerms: true,
      language: 'fr',
    });
    await expect(
      f.complete.execute({ ...f.callback, browserBinding: 'other-browser' }),
    ).resolves.toEqual({ kind: 'refused' });
    expect(f.provisionSignUp).not.toHaveBeenCalled();
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ kind: 'issued' });
    expect(f.verify).toHaveBeenCalledWith(expect.objectContaining({ signUp: true }));
    expect(f.provisionSignUp).toHaveBeenCalledWith(
      expect.objectContaining({
        identity: { ...connection, subject: 'subject' },
        email: 'camille@example.com',
        name: 'Camille',
        language: 'fr',
        accountLabel: '@camille',
      }),
    );
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.provisionSignUp).toHaveBeenCalledTimes(1);
  });

  it('refuses to create an account when GitHub gives no registration proof', async () => {
    const f = fixture({ provider: 'github', issuer: 'https://github.com' });
    await f.start.execute({ provider: 'github', rememberMe: false, acceptTerms: true });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.provisionSignUp).not.toHaveBeenCalled();
  });

  it('does not provision an existing GitHub account during ordinary sign-in', async () => {
    const f = fixture({ provider: 'github', issuer: 'https://github.com' });
    f.readLink.mockResolvedValue(null);
    await f.start.execute({ provider: 'github', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.provisionSignUp).not.toHaveBeenCalled();
  });

  it('refuses registration when provisioning reports a collision', async () => {
    const connection = { provider: 'github', issuer: 'https://github.com' } as const;
    const f = fixture(connection);
    f.verify.mockResolvedValueOnce({
      connection,
      subject: 'subject',
      registration: { email: 'camille@example.com', name: 'Camille' },
    });
    f.provisionSignUp.mockResolvedValueOnce(null);
    await f.start.execute({ provider: 'github', rememberMe: false, acceptTerms: true });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.current()?.snapshot.phase.kind).toBe('claimed');
  });

  it('refuses a provisioned account that does not satisfy the current sign-in policy', async () => {
    const connection = { provider: 'github', issuer: 'https://github.com' } as const;
    const f = fixture(connection);
    f.verify.mockResolvedValueOnce({
      connection,
      subject: 'subject',
      registration: { email: 'camille@example.com', name: 'Camille' },
    });
    f.isEligible.mockResolvedValueOnce(false);
    await f.start.execute({ provider: 'github', rememberMe: false, acceptTerms: true });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.current()?.snapshot.phase.kind).toBe('claimed');
  });

  it('refuses a concurrent identity collision after the transaction rolls back', async () => {
    const connection = { provider: 'github', issuer: 'https://github.com' } as const;
    const f = fixture(connection);
    f.verify.mockResolvedValueOnce({
      connection,
      subject: 'subject',
      registration: { email: 'camille@example.com', name: 'Camille' },
    });
    f.provisionSignUp.mockRejectedValueOnce(new FederatedSignInRefusedError());
    await f.start.execute({ provider: 'github', rememberMe: false, acceptTerms: true });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.current()?.snapshot.phase.kind).toBe('claimed');
  });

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
    f.readLink.mockResolvedValue(null);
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
      expect(f.clientId()).toBeUndefined();
      // A replayed callback answers nothing: its state is consumed.
      await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
      expect(f.verify).toHaveBeenCalledOnce();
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

describe('social callback deadline', () => {
  /** A provider that never answers, keeping the signal it was given. */
  function stall(f: ReturnType<typeof fixture>): { signal: AbortSignal | undefined } {
    const seen: { signal: AbortSignal | undefined } = { signal: undefined };
    f.verify.mockImplementationOnce(({ signal }) => {
      seen.signal = signal;
      return new Promise<never>(() => undefined);
    });
    return seen;
  }

  it('records a stalled provider as a failure on a link receipt within the gateway deadline', async () => {
    const f = fixture();
    // 600 ms left of the gateway's call: 100 ms for the provider, 500 ms kept for the receipt.
    f.setRemainingMs(600);
    const seen = stall(f);
    await f.startLink();
    await expect(f.complete.execute(f.callback)).resolves.toEqual({
      kind: 'issued',
      receipt: 'opaque-receipt',
      expiresAt: new Date('2026-11-21T12:02:00Z'),
      intent: 'link',
    });
    expect(seen.signal?.aborted).toBe(true);
    expect(f.current()?.snapshot.phase).toMatchObject({
      continuation: { outcome: { kind: 'failed' } },
    });
  });

  it('answers a stalled provider of a sign-in as unavailable and consumes the state', async () => {
    const f = fixture();
    f.setRemainingMs(600);
    stall(f);
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'unavailable' });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    expect(f.findLink).not.toHaveBeenCalled();
  });

  it('does not call the provider once only the receipt reserve is left', async () => {
    const f = fixture();
    f.setRemainingMs(450);
    await f.startLink();
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({
      kind: 'issued',
      intent: 'link',
    });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.current()?.snapshot.phase).toMatchObject({
      continuation: { outcome: { kind: 'failed' } },
    });
  });

  it('leaves the bound to the adapter timeout outside a request', async () => {
    const f = fixture();
    f.setRemainingMs(undefined);
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ kind: 'issued' });
    expect(f.verify.mock.calls[0]?.[0].signal.aborted).toBe(false);
  });
});

describe('social sign-in callback locks', () => {
  it('locks the account before the link, then checks the link again under its lock', async () => {
    const f = fixture();
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ kind: 'issued' });
    expect(f.locks).toEqual(['read link', 'account', 'link']);
    expect(f.isEligible).toHaveBeenCalledWith('user-id', {
      provider: 'google',
      issuer: 'https://issuer.example',
    });
  });

  it.each([
    { name: 'removed', locked: null },
    { name: 'linked again with a new id', locked: { id: 'another-link-id' } },
    { name: 'moved to another account', locked: { userId: 'another-user-id' } },
  ])('refuses a link $name between its read and its lock', async ({ locked }) => {
    const f = fixture();
    f.findLink.mockResolvedValueOnce(locked === null ? null : { ...f.link, ...locked });
    await f.start.execute({ provider: 'google', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
  });

  it('refuses a Microsoft link made through another application registration', async () => {
    for (const clientId of ['replaced-app', null]) {
      const f = fixture(microsoft);
      f.findLink.mockResolvedValueOnce({ ...f.link, clientId });
      await f.start.execute({ provider: 'microsoft', rememberMe: false });
      await expect(f.complete.execute(f.callback)).resolves.toEqual({ kind: 'refused' });
    }
    const f = fixture(microsoft);
    await f.start.execute({ provider: 'microsoft', rememberMe: false });
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ kind: 'issued' });
  });
});

describe('social callback receipts', () => {
  it('records beside the state the application that verified a link identity', async () => {
    const f = fixture(microsoft);
    f.verify.mockResolvedValueOnce({ connection: microsoft, subject: 'ms-482' });
    await f.startLink();
    await expect(f.complete.execute(f.callback)).resolves.toMatchObject({ intent: 'link' });
    expect(f.current()?.snapshot.phase).toMatchObject({
      continuation: { outcome: { kind: 'verified' } },
    });
    expect(f.clientId()).toBe('atelier-nord-app');
    expect(JSON.stringify(f.current()?.snapshot)).not.toContain('atelier-nord-app');
  });
});
