import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
import {
  FakeAccountSessions,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import { InMemorySsoReauthentication } from '../../../../models/federated-sign-in/sso-reauthentication.fixture.js';
import type { SamlMembership } from '../../../../models/sessions/saml-membership.model.js';
import {
  FakeAuthenticatorAppSecrets,
  FakeTotp,
} from '../../../../models/two-step/two-step.fixture.js';
import { StartSsoReauthentication } from '../start-sso-reauthentication/start-sso-reauthentication.use-case.js';
import { FinishSsoReauthentication } from './finish-sso-reauthentication.use-case.js';

const SESSION = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60';
const OTHER_SESSION = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a61';
const SECRET = 'JBSWY3DPEHPK3PXP';
const NORD = {
  provider: 'saml',
  issuer: 'https://idp.ateliernord.example',
  organizationId: '01938f6e-0000-7000-8000-000000000071',
  connectionId: 'directory',
} as const satisfies SamlLinkRecord['connection'];
const SUD = {
  provider: 'saml',
  issuer: 'https://idp.ateliersud.example',
  organizationId: '01938f6e-0000-7000-8000-000000000072',
  connectionId: 'directory',
} as const satisfies SamlLinkRecord['connection'];

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

describe('FinishSsoReauthentication', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let flows: InMemorySsoReauthentication;
  let user: User;
  let find: ReturnType<
    typeof vi.fn<(organizationId: string, userId: string) => Promise<SamlMembership | null>>
  >;
  let start: StartSsoReauthentication;
  let finish: FinishSsoReauthentication;
  let issued: number;

  /**
   * Starts a flow for the session and records the callback the way `CompleteSamlSignIn` does: the
   * assertion of `subject` resolved to the link `linkId` of `userId`, or a failure.
   */
  async function callback(
    sessionId: string,
    outcome: { readonly linkId: string; readonly userId: string } | 'failed' = {
      linkId: 'link-nord',
      userId: user.id,
    },
  ): Promise<string> {
    await start.execute({ actorUserId: user.id, sessionId, attemptSequence: null });
    const [flow] = flows.flowsOf(sessionId);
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
        outcome === 'failed'
          ? { kind: 'failed' }
          : {
              kind: 'verified',
              proof: { connection, subject: 'camille.martin', accountLabel: null },
              link: {
                id: outcome.linkId,
                userId: outcome.userId,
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

  function enableTwoStep(): void {
    accounts.state.twoStep.set(
      user.id,
      TwoStepVerification.enable(
        user.id,
        `sealed:${user.id}:${SECRET}`,
        FakeTotp.stepAt(new Date('2026-12-09T09:00:00Z')),
        'handle-1',
        new Date('2026-12-09T09:00:00Z'),
      ),
    );
    sessions.enrolled.add(user.id);
  }

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    clock = new FixedClock('2026-12-09T10:00:00Z');
    sessions = new FakeAccountSessions(clock);
    flows = new InMemorySsoReauthentication(accounts);
    user = accounts.seedUser('camille.martin@ateliernord.fr', true, 'unused');
    accounts.state.credentials.delete(user.id);
    sessions.seed(SESSION, user.id, null);
    sessions.seed(OTHER_SESSION, user.id, null);
    flows.seedLink({ id: 'link-nord', userId: user.id, connection: NORD }, 'member-nord');
    find = vi.fn((organizationId: string) =>
      Promise.resolve<SamlMembership | null>({
        organizationId,
        memberId: organizationId === NORD.organizationId ? 'member-nord' : 'member-sud',
      }),
    );
    issued = 0;
    const credentials = {
      issue: () => {
        issued += 1;
        return { state: `state-${String(issued)}`, browserBinding: `browser-${String(issued)}` };
      },
      digest,
    };
    start = new StartSsoReauthentication(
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
      { find },
      credentials,
      clock,
    );
    finish = new FinishSsoReauthentication(
      flows,
      sessions,
      { find },
      credentials,
      new FakeAuthenticatorAppSecrets(),
      new FakeTotp(),
      clock,
    );
  });

  it('opens the window of the session once and refuses the replayed receipt', async () => {
    const receipt = await callback(SESSION);

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).resolves.toEqual({
      authenticatedAt: clock.now(),
      expiresAt: new Date('2026-12-09T10:10:00Z'),
    });
    expect(sessions.sessions.get(SESSION)?.method).toBe('sso');
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
  });

  it('consumes a receipt redeemed in another session or by another account', async () => {
    const otherSession = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a62';
    const other = accounts.seedUser('other@ateliernord.fr', true, 'hashed:password');
    sessions.seed(otherSession, other.id, null);
    const receipt = await callback(SESSION);

    // The session of another person is not found before the receipt is even read.
    await expect(
      finish.execute({ actorUserId: other.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'session-not-found' } });
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: OTHER_SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });

    const second = await callback(SESSION);
    await expect(
      finish.execute({
        actorUserId: other.id,
        sessionId: otherSession,
        receipt: second,
        code: null,
      }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt: second, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
    await expect(sessions.check(user.id, OTHER_SESSION)).resolves.toBe('stale');
    // Only the two starts read a membership: no finish got past the binding.
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('refuses and consumes a receipt whose assertion named another account or link', async () => {
    const receipt = await callback(SESSION, { linkId: 'link-nord', userId: 'someone-else' });

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    expect(find).toHaveBeenCalledOnce();

    const failed = await callback(SESSION, 'failed');
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt: failed, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('refuses an expired receipt', async () => {
    const receipt = await callback(SESSION);
    clock.advance(2 * 60_000 + 1);

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
  });

  it('refuses when the bound link was revoked, even while another qualifying link remains', async () => {
    flows.seedLink({ id: 'link-sud', userId: user.id, connection: SUD }, 'member-sud');
    const receipt = await callback(SESSION);
    flows.revoke('link-nord');

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('refuses when organization-service confirms the member was removed or replaced', async () => {
    const removed = await callback(SESSION);
    find.mockResolvedValueOnce(null);
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt: removed, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });

    const replaced = await callback(SESSION);
    find.mockResolvedValueOnce({ organizationId: NORD.organizationId, memberId: 'new-member' });
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt: replaced, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
  });

  it('refuses a person removed and added again since the start, even when both sources agree', async () => {
    const receipt = await callback(SESSION);
    flows.state.memberships.set(`${NORD.organizationId}/${user.id}`, 'member-rejoined');
    find.mockResolvedValueOnce({
      organizationId: NORD.organizationId,
      memberId: 'member-rejoined',
    });

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
    expect(flows.flowsOf(SESSION)[0]?.reauthentication?.memberId).toBe('member-nord');
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('refuses when only the local copy of the memberships names another member', async () => {
    const receipt = await callback(SESSION);
    flows.state.memberships.set(`${NORD.organizationId}/${user.id}`, 'member-rejoined');

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
  });

  it('consumes the receipt before failing closed when the membership cannot be read', async () => {
    const receipt = await callback(SESSION);
    find.mockRejectedValueOnce(new Error('organization-service is down'));

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toBeInstanceOf(MembershipUnverifiable);
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-expired' } });
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('refuses once the setting is turned off, with the email methods', async () => {
    const receipt = await callback(SESSION);
    flows.enabled = false;

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: null }),
    ).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['email-code'] },
    });
  });

  it('requires the authenticator code with two-step verification and counts a wrong one', async () => {
    enableTwoStep();
    const withoutCode = await callback(SESSION);
    await expect(
      finish.execute({
        actorUserId: user.id,
        sessionId: SESSION,
        receipt: withoutCode,
        code: null,
      }),
    ).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['sso-and-authenticator-app'] },
    });

    const wrong = await callback(SESSION);
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt: wrong, code: '000000' }),
    ).rejects.toMatchObject({ refusal: { reason: 'two-step-code-invalid', remainingAttempts: 4 } });

    const right = await callback(SESSION);
    const code = FakeTotp.codeOf(SECRET, FakeTotp.stepAt(clock.now()));
    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt: right, code }),
    ).resolves.toBeDefined();
    expect(sessions.sessions.get(SESSION)?.method).toBe('two-step');
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('recent');
  });

  it('refuses an authenticator code for an account without two-step verification', async () => {
    const receipt = await callback(SESSION);

    await expect(
      finish.execute({ actorUserId: user.id, sessionId: SESSION, receipt, code: '123456' }),
    ).rejects.toMatchObject({ refusal: { reason: 'two-step-not-enabled' } });
  });
});
