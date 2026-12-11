import { beforeEach, describe, expect, it } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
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
import { Reauthenticate } from '../../authentication/reauthenticate/reauthenticate.use-case.js';
import { ReauthenticateWithEmailCode } from '../../authentication/reauthenticate-with-email-code/reauthenticate-with-email-code.use-case.js';
import { RequestReauthenticationEmailCode } from '../../authentication/request-reauthentication-email-code/request-reauthentication-email-code.use-case.js';
import type { ApproveDesktopHandoffInput } from './approve-desktop-handoff.input.js';
import { ApproveDesktopHandoff } from './approve-desktop-handoff.use-case.js';

/**
 * Constant PASSWORD
 *
 * @description
 * The password of Camille Martin.
 *
 * @type {string}
 */
const PASSWORD: string = 'atelier-nord-sprint-14';

/**
 * Constant SESSION_ID
 *
 * @description
 * The browser session that approves the handoff.
 *
 * @type {string}
 */
const SESSION_ID: string = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60';

/**
 * Constant OTHER_SESSION_ID
 *
 * @description
 * Another session of Camille Martin.
 *
 * @type {string}
 */
const OTHER_SESSION_ID: string = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a61';

/**
 * Constant CHALLENGE
 *
 * @description
 * The `S256` challenge of the desktop application.
 *
 * @type {string}
 */
const CHALLENGE: string = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

/**
 * Constant EPOCH
 *
 * @description
 * The handoff epoch of the deployment.
 *
 * @type {number}
 */
const EPOCH: number = 7;

/**
 * Constant APP_SECRET
 *
 * @description
 * The authenticator app secret of the two-step scenarios.
 *
 * @type {string}
 */
const APP_SECRET: string = 'JBSWY3DPEHPK3PXP';

describe('ApproveDesktopHandoff', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let codeSecrets: FakeCodeSecrets;
  let reauthenticate: Reauthenticate;
  let withEmailCode: ReauthenticateWithEmailCode;
  let approve: ApproveDesktopHandoff;
  let camille: User;

  /**
   * The input of Camille Martin's browser session with a password.
   *
   * @param overrides - The fields that differ.
   * @returns The input.
   */
  function input(overrides: Partial<ApproveDesktopHandoffInput> = {}): ApproveDesktopHandoffInput {
    return {
      actorUserId: camille.id,
      sessionId: SESSION_ID,
      codeChallenge: CHALLENGE,
      password: PASSWORD,
      code: null,
      emailCode: null,
      ...overrides,
    };
  }

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    clock = new FixedClock('2026-12-11T21:00:00Z');
    sessions = new FakeAccountSessions(clock);
    codeSecrets = new FakeCodeSecrets();
    const appSecrets: FakeAuthenticatorAppSecrets = new FakeAuthenticatorAppSecrets();
    const totp: FakeTotp = new FakeTotp();
    reauthenticate = new Reauthenticate(
      accounts,
      new FakePasswordHasher(),
      sessions,
      appSecrets,
      totp,
      clock,
    );
    withEmailCode = new ReauthenticateWithEmailCode(
      accounts,
      codeSecrets,
      sessions,
      appSecrets,
      totp,
      clock,
    );
    approve = new ApproveDesktopHandoff(reauthenticate, withEmailCode, sessions, clock, EPOCH);
    camille = accounts.seedUser('camille.martin@ateliernord.fr', true, `hashed:${PASSWORD}`);
    sessions.seed(SESSION_ID, camille.id, null);
    sessions.seed(OTHER_SESSION_ID, camille.id, null);
  });

  it('stores an approval of 5 minutes with the generation and the epoch, and no recent window', async () => {
    sessions.generations.set(camille.id, 3);

    const approval = await approve.execute(input());

    expect(approval.expiresAt).toEqual(new Date('2026-12-11T21:05:00Z'));
    expect(accounts.state.handoffApprovals).toEqual([
      {
        id: approval.approvalId,
        userId: camille.id,
        sessionId: SESSION_ID,
        codeChallenge: CHALLENGE,
        revocationGeneration: 3,
        epoch: EPOCH,
        expiresAt: new Date('2026-12-11T21:05:00Z'),
      },
    ]);
    expect(sessions.generationLocks).toEqual([camille.id]);
    expect(sessions.sessionLocks).toContain(SESSION_ID);
    await expect(sessions.check(camille.id, SESSION_ID)).resolves.toBe('stale');
  });

  it('keeps one unused approval per session, and those of the other sessions', async () => {
    const other = await approve.execute(input({ sessionId: OTHER_SESSION_ID }));
    await approve.execute(input());
    clock.advance(60_000);

    const latest = await approve.execute(input({ codeChallenge: `${CHALLENGE.slice(1)}A` }));

    expect(accounts.state.handoffApprovals.map((stored) => stored.id)).toEqual([
      other.approvalId,
      latest.approvalId,
    ]);
  });

  it('prunes the expired approvals of the account', async () => {
    await approve.execute(input({ sessionId: OTHER_SESSION_ID }));
    clock.advance(5 * 60_000);

    const latest = await approve.execute(input());

    expect(accounts.state.handoffApprovals.map((stored) => stored.id)).toEqual([latest.approvalId]);
  });

  it('counts a wrong password as the re-authentication does, and stores nothing', async () => {
    await expect(approve.execute(input({ password: 'not-the-password' }))).rejects.toMatchObject({
      refusal: { reason: 'password-incorrect', remainingAttempts: 4 },
    });

    expect(accounts.state.handoffApprovals).toEqual([]);
    expect(accounts.state.lockouts.get(camille.email.value)?.snapshot.failedAttempts).toBe(1);
  });

  it('refuses the session of another person or one that ended, without an attempt', async () => {
    sessions.seed(
      '019a6a2e-4b1c-7d3e-8f5a-000000000099',
      '019a5f3c-8d2e-7c4a-9b1f-ffffffffffff',
      null,
    );

    for (const sessionId of [
      '019a6a2e-4b1c-7d3e-8f5a-000000000099',
      '019a6a2e-4b1c-7d3e-8f5a-000000000098',
    ]) {
      await expect(approve.execute(input({ sessionId }))).rejects.toMatchObject({
        refusal: { reason: 'session-not-found' },
      });
    }
    expect(accounts.state.handoffApprovals).toEqual([]);
    expect(accounts.state.lockouts.size).toBe(0);
  });

  it('answers the route as unknown while the handoff is off', async () => {
    approve = new ApproveDesktopHandoff(reauthenticate, withEmailCode, sessions, clock, null);

    await expect(approve.execute(input())).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-disabled' },
    });
    expect(accounts.state.lockouts.size).toBe(0);
    expect(sessions.generationLocks).toEqual([]);
  });

  describe('with two-step verification', () => {
    beforeEach(() => {
      accounts.state.twoStep.set(
        camille.id,
        TwoStepVerification.enable(
          camille.id,
          `sealed:${camille.id}:${APP_SECRET}`,
          FakeTotp.stepAt(new Date('2026-12-11T20:00:00Z')),
          'handle-1',
          new Date('2026-12-11T20:00:00Z'),
        ),
      );
      sessions.enrolled.add(camille.id);
    });

    it('asks for the app instead of the password', async () => {
      await expect(approve.execute(input())).rejects.toMatchObject({
        refusal: { reason: 'reauthentication-required', methods: ['authenticator-app'] },
      });
      expect(accounts.state.handoffApprovals).toEqual([]);
    });

    it('approves with the code of the app', async () => {
      const approval = await approve.execute(
        input({
          password: null,
          code: FakeTotp.codeOf(APP_SECRET, FakeTotp.stepAt(clock.now())),
        }),
      );

      expect(accounts.state.handoffApprovals).toMatchObject([
        { id: approval.approvalId, revocationGeneration: 0, epoch: EPOCH },
      ]);
      expect(sessions.sessions.get(SESSION_ID)?.method).toBeNull();
    });
  });

  it('approves a passwordless account with a code sent to its address', async () => {
    accounts.state.credentials.delete(camille.id);
    accounts.state.socialProviders.add(camille.id);
    await new RequestReauthenticationEmailCode(accounts, codeSecrets, sessions, clock).execute({
      actorUserId: camille.id,
      sessionId: SESSION_ID,
    });

    const approval = await approve.execute(
      input({ password: null, emailCode: '482913', code: null }),
    );

    expect(accounts.state.handoffApprovals).toMatchObject([
      { id: approval.approvalId, sessionId: SESSION_ID },
    ]);
    expect(sessions.generationLocks).toEqual([camille.id]);
    await expect(
      approve.execute(input({ password: null, emailCode: '482913', code: null })),
    ).rejects.toMatchObject({ refusal: { reason: 'code-expired' } });
  });
});
