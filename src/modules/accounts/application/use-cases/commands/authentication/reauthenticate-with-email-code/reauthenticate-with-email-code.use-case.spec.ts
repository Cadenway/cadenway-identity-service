import { beforeEach, describe, expect, it } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
import { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import {
  FakeAccountSessions,
  FakeCodeSecrets,
  FakePasswordHasher,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import {
  FakeAuthenticatorAppSecrets,
  FakeTotp,
} from '../../../../models/two-step/two-step.fixture.js';
import { Reauthenticate } from '../reauthenticate/reauthenticate.use-case.js';
import { RequestReauthenticationEmailCode } from '../request-reauthentication-email-code/request-reauthentication-email-code.use-case.js';
import { ReauthenticateWithEmailCode } from './reauthenticate-with-email-code.use-case.js';

const SESSION: string = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60';
const OTHER_SESSION: string = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a61';
const SECRET: string = 'JBSWY3DPEHPK3PXP';

describe('passwordless email reauthentication', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let request: RequestReauthenticationEmailCode;
  let confirm: ReauthenticateWithEmailCode;
  let user: User;

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    clock = new FixedClock('2026-11-09T13:12:00Z');
    sessions = new FakeAccountSessions(clock);
    const secrets: FakeCodeSecrets = new FakeCodeSecrets();
    const appSecrets: FakeAuthenticatorAppSecrets = new FakeAuthenticatorAppSecrets();
    const totp: FakeTotp = new FakeTotp();
    user = accounts.seedUser('camille.martin@ateliernord.fr', true, 'unused');
    accounts.state.credentials.delete(user.id);
    accounts.state.socialProviders.add(user.id);
    sessions.seed(SESSION, user.id, null);
    sessions.seed(OTHER_SESSION, user.id, null);
    request = new RequestReauthenticationEmailCode(accounts, secrets, sessions, clock);
    confirm = new ReauthenticateWithEmailCode(accounts, secrets, sessions, appSecrets, totp, clock);
  });

  it('sends a code for the verified address and opens a recent window once', async () => {
    await expect(
      request.execute({ actorUserId: user.id, sessionId: SESSION }),
    ).resolves.toMatchObject({
      email: user.email.value,
      expiresAt: new Date('2026-11-09T13:22:00Z'),
    });
    expect(accounts.state.events).toEqual([
      expect.objectContaining({ name: 'reauthentication-code.issued.v1' }),
    ]);
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).resolves.toMatchObject({
      expiresAt: new Date('2026-11-09T13:22:00Z'),
    });
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'code-expired' } });
  });

  it('binds the code to the requesting session and shares the address resend throttle', async () => {
    await request.execute({ actorUserId: user.id, sessionId: SESSION });
    await expect(
      request.execute({ actorUserId: user.id, sessionId: OTHER_SESSION }),
    ).rejects.toMatchObject({ refusal: { reason: 'code-throttled' } });
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: OTHER_SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'code-invalid' } });
    await expect(sessions.check(user.id, OTHER_SESSION)).resolves.toBe('stale');
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).resolves.toBeDefined();
  });

  it('refuses to issue a code for an unverified address or a password-backed account', async () => {
    const unverified: User = accounts.seedUser('other@ateliernord.fr', false, 'unused');
    accounts.state.credentials.delete(unverified.id);
    sessions.seed(OTHER_SESSION, unverified.id, null);
    await expect(
      request.execute({ actorUserId: unverified.id, sessionId: OTHER_SESSION }),
    ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required' } });
    await expect(
      request.execute({ actorUserId: user.id, sessionId: OTHER_SESSION }),
    ).rejects.toMatchObject({ refusal: { reason: 'session-not-found' } });
    accounts.state.credentials.set(user.id, 'hashed:password');
    await expect(
      request.execute({ actorUserId: user.id, sessionId: SESSION }),
    ).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['password'] },
    });
    expect(accounts.state.events).toHaveLength(0);
    expect(accounts.state.codeRequests.size).toBe(0);
  });

  it('keeps email codes for an account of the company SSO only until the setting gives it the SSO', async () => {
    accounts.state.socialProviders.delete(user.id);
    const nord = {
      id: 'link-nord',
      connection: {
        provider: 'saml',
        issuer: 'https://idp.ateliernord.example',
        organizationId: '01938f6e-0000-7000-8000-000000000071',
        connectionId: 'directory',
      },
    } as const;
    accounts.state.companySso.set(user.id, { enabled: false, links: [nord] });
    await expect(
      request.execute({ actorUserId: user.id, sessionId: SESSION }),
    ).resolves.toMatchObject({ email: user.email.value });

    accounts.state.companySso.set(user.id, { enabled: true, links: [nord] });
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required', methods: ['sso'] } });
    await expect(
      request.execute({ actorUserId: user.id, sessionId: OTHER_SESSION }),
    ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required', methods: ['sso'] } });
    const legacy: Reauthenticate = new Reauthenticate(
      accounts,
      new FakePasswordHasher(),
      sessions,
      new FakeAuthenticatorAppSecrets(),
      new FakeTotp(),
      clock,
    );
    await expect(
      legacy.execute({ actorUserId: user.id, sessionId: SESSION, password: 'unused', code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required', methods: ['sso'] } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('refuses issuance without taking a resend slot when the address changes before the account lock', async () => {
    const changed = user.changeEmail(EmailAddress.of('new@ateliernord.fr'), clock.now());
    accounts.state.users.set(user.id, changed);
    const requestWithOldAddress = new RequestReauthenticationEmailCode(
      {
        run: (work) =>
          accounts.run((store) =>
            work({
              ...store,
              users: { ...store.users, findById: () => Promise.resolve(user) },
            }),
          ),
      },
      new FakeCodeSecrets(),
      sessions,
      clock,
    );

    await expect(
      requestWithOldAddress.execute({ actorUserId: user.id, sessionId: SESSION }),
    ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required' } });

    expect(accounts.state.events).toHaveLength(0);
    expect(accounts.state.codeRequests.size).toBe(0);
    await expect(
      request.execute({ actorUserId: user.id, sessionId: SESSION }),
    ).resolves.toMatchObject({ email: changed.email.value });
  });

  it('refuses a code after the verified email or the linked provider changes', async () => {
    await request.execute({ actorUserId: user.id, sessionId: SESSION });
    accounts.state.users.set(
      user.id,
      user.changeEmail(EmailAddress.of('new@ateliernord.fr'), clock.now()),
    );
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'code-invalid' } });
    accounts.state.users.set(user.id, user);
    accounts.state.socialProviders.delete(user.id);
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required' } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('requires both factors and keeps the email code usable after an incorrect authenticator code', async () => {
    accounts.state.twoStep.set(
      user.id,
      TwoStepVerification.enable(
        user.id,
        `sealed:${user.id}:${SECRET}`,
        FakeTotp.stepAt(new Date('2026-11-09T13:00:00Z')),
        'handle-1',
        new Date('2026-11-09T13:00:00Z'),
      ),
    );
    sessions.enrolled.add(user.id);
    await request.execute({ actorUserId: user.id, sessionId: SESSION });
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({
      refusal: {
        reason: 'reauthentication-required',
        methods: ['email-code-and-authenticator-app'],
      },
    });
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: '000000',
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'two-step-code-invalid', remainingAttempts: 4 } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
    const code: string = FakeTotp.codeOf(SECRET, FakeTotp.stepAt(clock.now()));
    await expect(
      confirm.execute({ actorUserId: user.id, sessionId: SESSION, emailCode: '482913', code }),
    ).resolves.toBeDefined();
    expect(sessions.sessions.get(SESSION)?.method).toBe('two-step');
  });

  it('refuses the authenticator-only route for a passwordless account', async () => {
    accounts.state.twoStep.set(
      user.id,
      TwoStepVerification.enable(
        user.id,
        `sealed:${user.id}:${SECRET}`,
        FakeTotp.stepAt(new Date('2026-11-09T13:00:00Z')),
        'handle-1',
        new Date('2026-11-09T13:00:00Z'),
      ),
    );
    const legacy: Reauthenticate = new Reauthenticate(
      accounts,
      new FakePasswordHasher(),
      sessions,
      new FakeAuthenticatorAppSecrets(),
      new FakeTotp(),
      clock,
    );
    await expect(
      legacy.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        password: null,
        code: FakeTotp.codeOf(SECRET, FakeTotp.stepAt(clock.now())),
      }),
    ).rejects.toMatchObject({
      refusal: {
        reason: 'reauthentication-required',
        methods: ['email-code-and-authenticator-app'],
      },
    });
  });

  it('expires the code and stops it after five wrong attempts', async () => {
    await request.execute({ actorUserId: user.id, sessionId: SESSION });
    for (let attempt: number = 0; attempt < 5; attempt += 1) {
      await expect(
        confirm.execute({
          actorUserId: user.id,
          sessionId: SESSION,
          emailCode: '111111',
          code: null,
        }),
      ).rejects.toMatchObject({ refusal: { reason: 'code-invalid' } });
    }
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'code-expired' } });
    clock.advance(30_000);
    await request.execute({ actorUserId: user.id, sessionId: SESSION });
    clock.advance(10 * 60_000);
    await expect(
      confirm.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        emailCode: '482913',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'code-expired' } });
  });
});
