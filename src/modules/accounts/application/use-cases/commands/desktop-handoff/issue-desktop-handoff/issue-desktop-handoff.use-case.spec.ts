import { beforeEach, describe, expect, it } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import {
  FakeAccountSessions,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import type { DesktopHandoffApproval } from '../../../../models/desktop-handoff/desktop-handoff-approval.model.js';
import { FakeDesktopHandoffSecrets } from '../../../../models/desktop-handoff/desktop-handoff.fixture.js';
import type { IssueDesktopHandoffInput } from './issue-desktop-handoff.input.js';
import { IssueDesktopHandoff } from './issue-desktop-handoff.use-case.js';

/**
 * Constant SESSION_ID
 *
 * @description
 * The browser session that issues the code.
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
 * Constant APPROVAL_ID
 *
 * @description
 * The approval of the browser session.
 *
 * @type {string}
 */
const APPROVAL_ID: string = '019b0f6e-2c4d-7a8b-9c0d-1e2f3a4b5c6d';

/**
 * Constant EPOCH
 *
 * @description
 * The handoff epoch of the deployment.
 *
 * @type {number}
 */
const EPOCH: number = 7;

describe('IssueDesktopHandoff', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let issue: IssueDesktopHandoff;
  let camille: User;

  /**
   * Stores an approval of the browser session.
   *
   * @param overrides - The fields that differ.
   */
  function approved(overrides: Partial<DesktopHandoffApproval> = {}): void {
    accounts.state.handoffApprovals.push({
      id: APPROVAL_ID,
      userId: camille.id,
      sessionId: SESSION_ID,
      codeChallenge: CHALLENGE,
      revocationGeneration: 0,
      epoch: EPOCH,
      expiresAt: new Date('2026-12-11T21:05:00Z'),
      ...overrides,
    });
  }

  /**
   * The input of the browser session with its approval.
   *
   * @param overrides - The fields that differ.
   * @returns The input.
   */
  function input(overrides: Partial<IssueDesktopHandoffInput> = {}): IssueDesktopHandoffInput {
    return {
      actorUserId: camille.id,
      sessionId: SESSION_ID,
      codeChallenge: CHALLENGE,
      approvalId: APPROVAL_ID,
      ...overrides,
    };
  }

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    clock = new FixedClock('2026-12-11T21:01:00Z');
    sessions = new FakeAccountSessions(clock);
    issue = new IssueDesktopHandoff(
      accounts,
      sessions,
      new FakeDesktopHandoffSecrets(),
      clock,
      EPOCH,
    );
    camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:password');
    sessions.seed(SESSION_ID, camille.id, null);
    sessions.seed(OTHER_SESSION_ID, camille.id, null);
  });

  it('spends the approval and stores the hash of a code of 120 seconds', async () => {
    approved();

    const issued = await issue.execute(input());

    expect(issued).toEqual({
      code: 'handoff-code-1',
      expiresAt: new Date('2026-12-11T21:03:00Z'),
    });
    expect(accounts.state.handoffApprovals).toEqual([]);
    expect(accounts.state.handoffCodes).toEqual([
      {
        codeHash: 'hash:handoff-code-1',
        userId: camille.id,
        sessionId: SESSION_ID,
        codeChallenge: CHALLENGE,
        revocationGeneration: 0,
        epoch: EPOCH,
        expiresAt: new Date('2026-12-11T21:03:00Z'),
      },
    ]);
    expect(sessions.generationLocks).toEqual([camille.id]);
    expect(sessions.sessionLocks).toEqual([SESSION_ID]);
  });

  it('records the generation it locked', async () => {
    sessions.generations.set(camille.id, 2);
    approved({ revocationGeneration: 2 });

    await issue.execute(input());

    expect(accounts.state.handoffCodes).toMatchObject([{ revocationGeneration: 2 }]);
  });

  it('asks for a proof without an approval, and a second time with a spent one', async () => {
    approved();

    await expect(issue.execute(input({ approvalId: null }))).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['password'] },
    });
    await issue.execute(input());
    await expect(issue.execute(input())).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['password'] },
    });
    expect(accounts.state.handoffCodes).toHaveLength(1);
  });

  it.each<[string, Partial<DesktopHandoffApproval>, Partial<IssueDesktopHandoffInput>]>([
    ['another challenge', {}, { codeChallenge: `${CHALLENGE.slice(1)}A` }],
    ['another session', { sessionId: OTHER_SESSION_ID }, {}],
    ['an older generation', { revocationGeneration: -1 }, {}],
    ['another epoch', { epoch: EPOCH - 1 }, {}],
    ['an expired approval', { expiresAt: new Date('2026-12-11T21:01:00Z') }, {}],
    ['an unknown approval', { id: '019b0f6e-2c4d-7a8b-9c0d-000000000000' }, {}],
  ])('refuses %s as a missing approval, and stores no code', async (_, stored, given) => {
    approved(stored);

    await expect(issue.execute(input(given))).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['password'] },
    });

    expect(accounts.state.handoffApprovals).toHaveLength(1);
    expect(accounts.state.handoffCodes).toEqual([]);
  });

  it('refuses an approval made before the generation advanced', async () => {
    approved();
    await sessions.advanceRevocationGeneration(camille.id);

    await expect(issue.execute(input())).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required' },
    });
  });

  it('answers session-not-found for a session that ended or of another person', async () => {
    approved();
    const sessionOfInes: string = '019a6a2e-4b1c-7d3e-8f5a-000000000099';
    sessions.seed(sessionOfInes, '019a5f3c-8d2e-7c4a-9b1f-ffffffffffff', null);

    for (const sessionId of [sessionOfInes, '019a6a2e-4b1c-7d3e-8f5a-000000000098']) {
      await expect(issue.execute(input({ sessionId }))).rejects.toMatchObject({
        refusal: { reason: 'session-not-found' },
      });
    }
    await expect(
      issue.execute(input({ actorUserId: '019a5f3c-8d2e-7c4a-9b1f-000000000000' })),
    ).rejects.toMatchObject({ refusal: { reason: 'session-not-found' } });
    expect(accounts.state.handoffApprovals).toHaveLength(1);
  });

  it('answers the route as unknown while the handoff is off', async () => {
    approved();
    issue = new IssueDesktopHandoff(
      accounts,
      sessions,
      new FakeDesktopHandoffSecrets(),
      clock,
      null,
    );

    await expect(issue.execute(input())).rejects.toMatchObject({
      refusal: { reason: 'desktop-handoff-disabled' },
    });
    expect(accounts.state.handoffApprovals).toHaveLength(1);
  });
});
