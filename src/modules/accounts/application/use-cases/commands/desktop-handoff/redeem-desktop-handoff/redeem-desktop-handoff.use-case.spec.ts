import { beforeEach, describe, expect, it } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import {
  FakeAccountSessions,
  FakeSessionOpener,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import type { DesktopHandoffCode } from '../../../../models/desktop-handoff/desktop-handoff-code.model.js';
import {
  FakeDesktopHandoffSecrets,
  FakeFederatedMemberships,
} from '../../../../models/desktop-handoff/desktop-handoff.fixture.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import { FIREFOX } from '../../../../models/two-step/two-step.fixture.js';
import { RedeemDesktopHandoff } from './redeem-desktop-handoff.use-case.js';

/**
 * Constant SESSION_ID
 *
 * @description
 * The browser session that issued the code.
 *
 * @type {string}
 */
const SESSION_ID: string = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60';

/**
 * Constant CODE
 *
 * @description
 * The code the desktop application received.
 *
 * @type {string}
 */
const CODE: string = 'handoff-code-a';

/**
 * Constant VERIFIER
 *
 * @description
 * The verifier the desktop application kept.
 *
 * @type {string}
 */
const VERIFIER: string = 'verifier-a';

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
 * Constant ATELIER_NORD
 *
 * @description
 * The organization of the mockup.
 *
 * @type {string}
 */
const ATELIER_NORD: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';

/**
 * Constant MEMBER_ID
 *
 * @description
 * The membership of Camille Martin at Atelier Nord.
 *
 * @type {string}
 */
const MEMBER_ID: string = '019a5f3c-8d2e-7c4a-9b1f-000000000001';

describe('RedeemDesktopHandoff', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let opener: FakeSessionOpener;
  let memberships: FakeFederatedMemberships;
  let redeem: RedeemDesktopHandoff;
  let camille: User;

  /**
   * Stores the code of the browser session.
   *
   * @param overrides - The fields that differ.
   */
  function issued(overrides: Partial<DesktopHandoffCode> = {}): void {
    accounts.state.handoffCodes.push({
      codeHash: `hash:${CODE}`,
      userId: camille.id,
      sessionId: SESSION_ID,
      codeChallenge: FakeDesktopHandoffSecrets.challengeOf(VERIFIER),
      revocationGeneration: 0,
      epoch: EPOCH,
      expiresAt: new Date('2026-12-11T21:03:00Z'),
      ...overrides,
    });
  }

  /**
   * Builds the use case for an epoch and an authority.
   *
   * @param epoch - The handoff epoch.
   * @param authority - The membership authority.
   * @returns The use case.
   */
  function redeemer(
    epoch: number | null,
    authority: FakeFederatedMemberships | null,
  ): RedeemDesktopHandoff {
    return new RedeemDesktopHandoff(
      accounts,
      sessions,
      opener,
      authority,
      new FakeDesktopHandoffSecrets(),
      clock,
      epoch,
    );
  }

  /**
   * Redeems the code from the desktop window.
   *
   * @param verifier - The verifier sent.
   * @returns What the use case answers.
   */
  function redeemed(verifier: string = VERIFIER): ReturnType<RedeemDesktopHandoff['execute']> {
    return redeem.execute({ code: CODE, codeVerifier: verifier, client: FIREFOX });
  }

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    clock = new FixedClock('2026-12-11T21:02:00Z');
    accounts.databaseClock = clock;
    sessions = new FakeAccountSessions(clock);
    opener = new FakeSessionOpener(accounts);
    memberships = new FakeFederatedMemberships();
    redeem = redeemer(EPOCH, memberships);
    camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:password');
    sessions.seed(SESSION_ID, camille.id, null);
  });

  it('opens a persistent session in the membership of the issuing session', async () => {
    sessions.issuing.set(SESSION_ID, {
      membership: { organizationId: ATELIER_NORD, memberId: MEMBER_ID },
      samlMembership: null,
      samlLinkId: null,
    });
    issued();

    const outcome = await redeemed();

    expect(outcome.session).toMatchObject({ token: 'token-1', persistent: true });
    expect(outcome.user).toMatchObject({ id: camille.id, email: camille.email.value });
    expect(opener.opened).toEqual([
      {
        request: {
          userId: camille.id,
          persistent: true,
          client: FIREFOX,
          authentication: null,
          newDeviceNotice: expect.any(Object) as unknown,
          startingMembership: { organizationId: ATELIER_NORD, memberId: MEMBER_ID },
        },
        inTransaction: true,
      },
    ]);
    expect(accounts.state.handoffCodes).toEqual([]);
    expect(sessions.generationLocks).toEqual([camille.id]);
    expect(sessions.sessionLocks).toEqual([SESSION_ID]);
  });

  it('refuses a replayed code', async () => {
    issued();
    await redeemed();

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(opener.opened).toHaveLength(1);
  });

  it('spends the code on a wrong verifier', async () => {
    issued();

    await expect(redeemed('verifier-b')).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(opener.opened).toEqual([]);
  });

  it.each<[string, Partial<DesktopHandoffCode>]>([
    ['of another epoch', { epoch: EPOCH + 1 }],
    ['expired', { expiresAt: new Date('2026-12-11T21:02:00Z') }],
    ['issued before the generation advanced', { revocationGeneration: -1 }],
  ])('refuses a code %s, and spends it', async (_, stored) => {
    issued(stored);

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(accounts.state.handoffCodes).toEqual([]);
    expect(opener.opened).toEqual([]);
  });

  it('refuses a code that expired by the database clock in the last transaction', async () => {
    issued();
    accounts.databaseClock = new FixedClock('2026-12-11T21:03:00Z');

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(opener.opened).toEqual([]);
  });

  it('reads the database clock once the issuing session is locked', async () => {
    issued();
    const describe: FakeAccountSessions['describe'] = sessions.describe.bind(sessions);
    sessions.describe = async (userId, sessionId, lock) => {
      // The code expires while the last transaction waits for the lock on the issuing session.
      if (lock) accounts.databaseClock = new FixedClock('2026-12-11T21:03:00Z');
      return describe(userId, sessionId, lock);
    };

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(opener.opened).toEqual([]);
  });

  it('refuses a code once the generation advanced after it was taken', async () => {
    issued();
    accounts.afterCodeTaken = (): Promise<void> => sessions.advanceRevocationGeneration(camille.id);

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(accounts.state.handoffCodes).toEqual([]);
    expect(opener.opened).toEqual([]);
  });

  it('refuses a code whose issuing session ended before or during the redemption', async () => {
    issued();
    const session = sessions.sessions.get(SESSION_ID);
    if (session === undefined) throw new Error('The session is seeded.');
    session.open = false;

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });

    session.open = true;
    issued();
    let checks: number = 0;
    const describe: FakeAccountSessions['describe'] = sessions.describe.bind(sessions);
    sessions.describe = async (userId, sessionId, lock) => {
      checks += 1;
      if (lock) session.open = false;
      return describe(userId, sessionId, lock);
    };

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(checks).toBe(2);
    expect(opener.opened).toEqual([]);
  });

  it('refuses the code of an account whose deletion is scheduled', async () => {
    const ines: User = accounts.seedUser(
      'ines.moreau@ateliernord.fr',
      true,
      'hashed:password',
      new Date('2027-01-10T21:00:00Z'),
    );
    sessions.seed(SESSION_ID, ines.id, null);
    issued({ userId: ines.id });

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
    expect(opener.opened).toEqual([]);
  });

  it('refuses the code of an account that no longer exists', async () => {
    issued({ userId: '019a5f3c-8d2e-7c4a-9b1f-000000000000' });

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-refused' },
    });
  });

  describe('from a session opened through SAML', () => {
    beforeEach(() => {
      sessions.issuing.set(SESSION_ID, {
        membership: { organizationId: ATELIER_NORD, memberId: MEMBER_ID },
        samlMembership: { organizationId: ATELIER_NORD, memberId: MEMBER_ID },
        samlLinkId: '019a6a2e-4b1c-7d3e-8f5a-5a3117000001',
      });
      issued();
    });

    it('binds the new session to the source membership Organization still vouches for', async () => {
      memberships.memberships.set(`${ATELIER_NORD}/${camille.id}`, {
        organizationId: ATELIER_NORD,
        memberId: MEMBER_ID,
      });

      await redeemed();

      expect(opener.opened[0]?.request).toMatchObject({
        samlMembership: { organizationId: ATELIER_NORD, memberId: MEMBER_ID },
        samlLinkId: '019a6a2e-4b1c-7d3e-8f5a-5a3117000001',
      });
    });

    it('refuses the code once the membership ended or changed', async () => {
      await expect(redeemed()).rejects.toMatchObject({
        refusal: { reason: 'desktop-handoff-refused' },
      });

      issued();
      memberships.memberships.set(`${ATELIER_NORD}/${camille.id}`, {
        organizationId: ATELIER_NORD,
        memberId: '019a5f3c-8d2e-7c4a-9b1f-000000000002',
      });
      await expect(redeemed()).rejects.toMatchObject({
        refusal: { reason: 'desktop-handoff-refused' },
      });
      expect(opener.opened).toEqual([]);
    });

    it('answers that the membership cannot be verified, and spends the code', async () => {
      memberships.memberships.set(`${ATELIER_NORD}/${camille.id}`, new Error('unreachable'));

      await expect(redeemed()).rejects.toBeInstanceOf(MembershipUnverifiable);

      redeem = redeemer(EPOCH, null);
      issued();
      await expect(redeemed()).rejects.toBeInstanceOf(MembershipUnverifiable);
      expect(accounts.state.handoffCodes).toEqual([]);
      expect(opener.opened).toEqual([]);
    });
  });

  it('answers the route as unknown while the handoff is off, and keeps the code', async () => {
    issued();
    redeem = redeemer(null, memberships);

    await expect(redeemed()).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-disabled' },
    });
    expect(accounts.state.handoffCodes).toHaveLength(1);
  });
});
