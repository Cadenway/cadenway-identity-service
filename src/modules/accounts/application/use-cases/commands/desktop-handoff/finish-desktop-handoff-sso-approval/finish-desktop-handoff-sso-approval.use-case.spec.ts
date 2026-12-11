import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import {
  FakeAccountSessions,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import { InMemorySsoReauthentication } from '../../../../models/federated-sign-in/sso-reauthentication.fixture.js';
import type { SamlMembership } from '../../../../models/sessions/saml-membership.model.js';
import {
  FakeAuthenticatorAppSecrets,
  FakeTotp,
} from '../../../../models/two-step/two-step.fixture.js';
import { FinishSsoReauthentication } from '../../federated-sign-in/finish-sso-reauthentication/finish-sso-reauthentication.use-case.js';
import { StartSsoReauthentication } from '../../federated-sign-in/start-sso-reauthentication/start-sso-reauthentication.use-case.js';
import { StartDesktopHandoffSsoApproval } from '../start-desktop-handoff-sso-approval/start-desktop-handoff-sso-approval.use-case.js';
import { FinishDesktopHandoffSsoApproval } from './finish-desktop-handoff-sso-approval.use-case.js';

const SESSION = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const EPOCH = 3;
const NORD = {
  provider: 'saml',
  issuer: 'https://idp.ateliernord.example',
  organizationId: '01938f6e-0000-7000-8000-000000000071',
  connectionId: 'directory',
} as const satisfies SamlLinkRecord['connection'];

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

describe('FinishDesktopHandoffSsoApproval', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let flows: InMemorySsoReauthentication;
  let user: User;
  let start: StartDesktopHandoffSsoApproval;
  let reauthentication: StartSsoReauthentication;
  let finish: FinishSsoReauthentication;
  let issued: number;
  let duringMembershipRead: (() => Promise<void>) | null;

  /** Completes the newest flow of the session as the SAML callback does, for the bound link. */
  function callback(): string {
    const flow = flows.flowsOf(SESSION).at(-1);
    if (flow === undefined) throw new Error('The start committed no flow.');
    const connection = flow.snapshot.connection;
    if (connection.provider !== 'saml') throw new Error('Expected a SAML flow.');
    const receipt = `receipt-${String(issued)}`;
    const claimed = flow.claim(
      {
        provider: 'saml',
        stateHash: digest(`state-${String(issued)}`),
        browserBindingHash: digest(`browser-${String(issued)}`),
      },
      clock.now(),
    );
    flows.replace(
      claimed.completeReauthentication(
        {
          kind: 'verified',
          proof: { connection, subject: 'camille.martin', accountLabel: null },
          link: {
            id: 'link-nord',
            userId: user.id,
            identity: { ...connection, subject: 'camille.martin' },
            status: 'active',
          },
        },
        digest(receipt),
        clock.now(),
      ),
    );
    return receipt;
  }

  /** The use case of the epoch. */
  function approval(epoch: number | null = EPOCH): FinishDesktopHandoffSsoApproval {
    return new FinishDesktopHandoffSsoApproval(finish, sessions, clock, epoch);
  }

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    clock = new FixedClock('2026-12-11T21:00:00Z');
    sessions = new FakeAccountSessions(clock);
    flows = new InMemorySsoReauthentication(accounts);
    user = accounts.seedUser('camille.martin@ateliernord.fr', true, 'unused');
    accounts.state.credentials.delete(user.id);
    sessions.seed(SESSION, user.id, null);
    flows.seedLink({ id: 'link-nord', userId: user.id, connection: NORD }, 'member-nord');
    const memberships = {
      find: async (organizationId: string): Promise<SamlMembership | null> => {
        const between = duringMembershipRead;
        duringMembershipRead = null;
        await between?.();
        return { organizationId, memberId: 'member-nord' };
      },
    };
    issued = 0;
    duringMembershipRead = null;
    const credentials = {
      issue: () => {
        issued += 1;
        return { state: `state-${String(issued)}`, browserBinding: `browser-${String(issued)}` };
      },
      digest,
    };
    reauthentication = new StartSsoReauthentication(
      flows,
      sessions,
      {
        findByVerifiedDomain: () => null,
        findByConnection: (connection) => ({
          connection,
          authorizationUrl: () =>
            Promise.resolve({
              url: new URL('https://idp.ateliernord.example/sso'),
              issuedAt: clock.now(),
            }),
          verify: () => Promise.resolve({ kind: 'unavailable' }),
        }),
      },
      memberships,
      credentials,
      clock,
    );
    start = new StartDesktopHandoffSsoApproval(reauthentication, EPOCH);
    finish = new FinishSsoReauthentication(
      flows,
      sessions,
      memberships,
      credentials,
      new FakeAuthenticatorAppSecrets(),
      new FakeTotp(),
      clock,
    );
  });

  it('records the approval of the challenge of the flow, once, and opens no window', async () => {
    sessions.generations.set(user.id, 2);
    await start.execute({
      actorUserId: user.id,
      sessionId: SESSION,
      codeChallenge: CHALLENGE,
      attemptSequence: null,
    });
    const receipt = callback();

    const recorded = await approval().execute({
      actorUserId: user.id,
      sessionId: SESSION,
      receipt,
      code: null,
    });

    expect(recorded.expiresAt).toEqual(new Date('2026-12-11T21:05:00Z'));
    expect(accounts.state.handoffApprovals).toMatchObject([
      {
        id: recorded.approvalId,
        sessionId: SESSION,
        codeChallenge: CHALLENGE,
        revocationGeneration: 2,
        epoch: EPOCH,
      },
    ]);
    expect(sessions.sessions.get(SESSION)?.method).toBeNull();
    await expect(
      approval().execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
  });

  it('refuses a finish superseded by a newer start, and keeps the newer approval', async () => {
    const newer = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5';
    await start.execute({
      actorUserId: user.id,
      sessionId: SESSION,
      codeChallenge: CHALLENGE,
      attemptSequence: 1,
    });
    const olderReceipt = callback();
    const newerApproval: { id?: string } = {};
    duringMembershipRead = async () => {
      await start.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        codeChallenge: newer,
        attemptSequence: 2,
      });
      const newerReceipt = callback();
      const recorded = await approval().execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt: newerReceipt,
        code: null,
      });
      newerApproval.id = recorded.approvalId;
    };

    await expect(
      approval().execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt: olderReceipt,
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    expect(newerApproval.id).toBeDefined();
    expect(accounts.state.handoffApprovals).toMatchObject([
      { id: newerApproval.id, codeChallenge: newer },
    ]);
  });

  it('consumes the receipt of a flow of another epoch, and records nothing', async () => {
    await start.execute({
      actorUserId: user.id,
      sessionId: SESSION,
      codeChallenge: CHALLENGE,
      attemptSequence: null,
    });
    const receipt = callback();

    await expect(
      approval(EPOCH + 1).execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt,
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    await expect(
      approval().execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    expect(accounts.state.handoffApprovals).toEqual([]);
  });

  it('never takes the receipt of a re-authentication, nor opens a window for an approval', async () => {
    await reauthentication.execute({
      actorUserId: user.id,
      sessionId: SESSION,
      attemptSequence: null,
    });
    const windowReceipt = callback();
    await expect(
      approval().execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt: windowReceipt,
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });

    await start.execute({
      actorUserId: user.id,
      sessionId: SESSION,
      codeChallenge: CHALLENGE,
      attemptSequence: null,
    });
    const approvalReceipt = callback();
    await expect(
      finish.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt: approvalReceipt,
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    expect(sessions.sessions.get(SESSION)?.method).toBeNull();
  });

  it('answers the routes as unknown while the handoff is off', async () => {
    await expect(
      new StartDesktopHandoffSsoApproval(reauthentication, null).execute({
        actorUserId: user.id,
        sessionId: SESSION,
        codeChallenge: CHALLENGE,
        attemptSequence: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'desktop-handoff-disabled' } });
    await expect(
      approval(null).execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt: 'r',
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'desktop-handoff-disabled' } });
    expect(flows.flowsOf(SESSION)).toEqual([]);
  });
});
