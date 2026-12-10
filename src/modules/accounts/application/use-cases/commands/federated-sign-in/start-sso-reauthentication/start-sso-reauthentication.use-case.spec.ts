import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { SamlLinkRecord } from '../../../../models/federated-sign-in/saml-link-record.model.js';
import { InMemorySsoReauthentication } from '../../../../models/federated-sign-in/sso-reauthentication.fixture.js';
import {
  FakeAccountSessions,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import type { SamlMembership } from '../../../../models/sessions/saml-membership.model.js';
import type { SamlSignInConnection } from '../../../../ports/outbound/federation/saml/saml-sign-in-connection.port.js';
import { samlRequestId } from '../../../../services/federated-sign-in/saml-request-id.service.js';
import { StartSsoReauthentication } from './start-sso-reauthentication.use-case.js';

const SESSION = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60';
const OTHER_SESSION = '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a61';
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

describe('StartSsoReauthentication', () => {
  let accounts: InMemoryAccounts;
  let clock: FixedClock;
  let sessions: FakeAccountSessions;
  let flows: InMemorySsoReauthentication;
  let user: User;
  let authorizationUrl: ReturnType<typeof vi.fn<SamlSignInConnection['authorizationUrl']>>;
  let find: ReturnType<
    typeof vi.fn<(organizationId: string, userId: string) => Promise<SamlMembership | null>>
  >;
  let start: StartSsoReauthentication;
  let issued: number;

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
    authorizationUrl = vi.fn<SamlSignInConnection['authorizationUrl']>(
      (requestId, relayState, options) =>
        Promise.resolve({
          url: new URL(
            `https://idp.ateliernord.example/sso?id=${requestId}&relay=${relayState}&force=${String(options?.forceAuthn)}`,
          ),
          issuedAt: clock.now(),
        }),
    );
    find = vi.fn((organizationId: string) =>
      Promise.resolve<SamlMembership | null>({
        organizationId,
        memberId: organizationId === NORD.organizationId ? 'member-nord' : 'member-sud',
      }),
    );
    issued = 0;
    start = new StartSsoReauthentication(
      flows,
      sessions,
      {
        findByVerifiedDomain: () => null,
        findByConnection: (connection) => ({
          connection,
          authorizationUrl,
          verify: () => Promise.resolve({ kind: 'unavailable' }),
        }),
      },
      { find },
      {
        issue: () => {
          issued += 1;
          return { state: `state-${String(issued)}`, browserBinding: `browser-${String(issued)}` };
        },
        digest,
      },
      clock,
    );
  });

  it('commits a flow bound to the account, the session and the link, and asks the identity provider to authenticate again', async () => {
    const started = await start.execute({
      actorUserId: user.id,
      sessionId: SESSION.toUpperCase(),
      attemptSequence: null,
    });

    const [flow] = flows.flowsOf(SESSION);
    expect(flow?.reauthentication).toEqual({
      userId: user.id,
      sessionId: SESSION,
      linkId: 'link-nord',
      memberId: 'member-nord',
    });
    expect(flow?.snapshot).toMatchObject({
      connection: NORD,
      persistent: false,
      stateHash: digest('state-1'),
      browserBindingHash: digest('browser-1'),
    });
    expect(authorizationUrl).toHaveBeenCalledExactlyOnceWith(
      samlRequestId(flow?.snapshot.id ?? ''),
      'state-1',
      { forceAuthn: true },
    );
    expect(started).toMatchObject({
      kind: 'started',
      browserBinding: 'browser-1',
      expiresAt: new Date('2026-12-09T10:10:00Z'),
    });
    if (started.kind !== 'started') throw new Error('Expected a redirect.');
    expect(new URL(started.authorizationUrl).searchParams.get('force')).toBe('true');
    await expect(sessions.check(user.id, SESSION)).resolves.toBe('stale');
  });

  it('replaces the previous flow of the session and keeps those of the other sessions', async () => {
    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
    await start.execute({ actorUserId: user.id, sessionId: OTHER_SESSION, attemptSequence: null });
    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });

    expect(flows.flowsOf(SESSION).map((flow) => flow.snapshot.stateHash)).toEqual([
      digest('state-3'),
    ]);
    expect(flows.flowsOf(OTHER_SESSION)).toHaveLength(1);
  });

  describe('order of the starts', () => {
    const NEWER = 1_796_900_002_000;
    const OLDER = 1_796_900_001_000;

    it('refuses a start applied after a newer one of the session, and keeps the newer flow', async () => {
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });

      await expect(
        start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER }),
      ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-superseded' } });

      expect(flows.flowsOf(SESSION).map((flow) => flow.snapshot.stateHash)).toEqual([
        digest('state-1'),
      ]);
      expect(flows.attemptSequencesOf(SESSION)).toEqual([NEWER]);
      expect(authorizationUrl).toHaveBeenCalledOnce();
    });

    it('answers the refusals of the membership before the order', async () => {
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });
      find.mockResolvedValue(null);

      await expect(
        start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER }),
      ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });

      expect(flows.attemptSequencesOf(SESSION)).toEqual([NEWER]);
    });

    it('refuses a stale start whose newer one commits while it reads the membership', async () => {
      find.mockImplementationOnce(async (organizationId) => {
        // The newer start of another tab commits while this one reads the membership.
        await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });
        return { organizationId, memberId: 'member-nord' };
      });

      await expect(
        start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER }),
      ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-superseded' } });

      expect(flows.attemptSequencesOf(SESSION)).toEqual([NEWER]);
    });

    it('lets a newer, an equal and an unordered start replace the flow', async () => {
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER });
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });
      expect(flows.attemptSequencesOf(SESSION)).toEqual([NEWER]);
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });
      expect(flows.flowsOf(SESSION).map((flow) => flow.snapshot.stateHash)).toEqual([
        digest('state-3'),
      ]);
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
      expect(flows.attemptSequencesOf(SESSION)).toEqual([null]);
      // A flow started without order holds none.
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER });
      expect(flows.attemptSequencesOf(SESSION)).toEqual([OLDER]);
    });

    it('orders only the starts of the same session', async () => {
      await start.execute({
        actorUserId: user.id,
        sessionId: OTHER_SESSION,
        attemptSequence: NEWER,
      });

      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER });

      expect(flows.attemptSequencesOf(SESSION)).toEqual([OLDER]);
      expect(flows.attemptSequencesOf(OTHER_SESSION)).toEqual([NEWER]);
    });

    it('lets a lower start replace a newer flow once that flow expired', async () => {
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });
      clock.advance(10 * 60_000);

      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER });

      expect(flows.attemptSequencesOf(SESSION)).toEqual([OLDER]);
    });

    it('answers the refusals of the account before the order', async () => {
      await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: NEWER });
      flows.enabled = false;

      await expect(
        start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: OLDER }),
      ).rejects.toMatchObject({ refusal: { reason: 'reauthentication-required' } });
    });
  });

  it('keeps email codes for an account of the company SSO while the setting is off', async () => {
    flows.enabled = false;

    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['email-code'] },
    });
    expect(flows.state.flows).toHaveLength(0);
    expect(find).not.toHaveBeenCalled();
  });

  it('refuses an account with a password, without a qualifying link, or another session', async () => {
    accounts.state.credentials.set(user.id, 'hashed:password');
    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['password'] },
    });
    accounts.state.credentials.delete(user.id);
    flows.unconfigured.add(NORD.connectionId);
    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toMatchObject({
      refusal: { reason: 'reauthentication-required', methods: ['password'] },
    });
    flows.unconfigured.clear();
    const other = accounts.seedUser('other@ateliernord.fr', true, 'hashed:password');
    await expect(
      start.execute({ actorUserId: other.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toMatchObject({
      refusal: { reason: 'session-not-found' },
    });
    expect(flows.state.flows).toHaveLength(0);
  });

  it('fails closed without consuming anything when organization-service cannot confirm the membership', async () => {
    find.mockRejectedValue(new Error('organization-service is down'));

    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toBeInstanceOf(MembershipUnverifiable);
    expect(flows.state.flows).toHaveLength(0);
  });

  it('skips a link whose member was removed or replaced and binds the next qualifying one', async () => {
    flows.seedLink({ id: 'link-sud', userId: user.id, connection: SUD }, 'member-sud');
    find.mockResolvedValueOnce(null);

    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
    expect(flows.flowsOf(SESSION)[0]?.reauthentication?.linkId).toBe('link-sud');

    find.mockResolvedValueOnce({ organizationId: NORD.organizationId, memberId: 'new-member' });
    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
    expect(flows.flowsOf(SESSION).map((flow) => flow.reauthentication?.linkId)).toEqual([
      'link-sud',
    ]);
  });

  it('targets the SAML link each session was opened through, before the most recent one', async () => {
    flows.seedLink({ id: 'link-sud', userId: user.id, connection: SUD }, 'member-sud');
    sessions.samlLinks.set(SESSION, 'link-sud');
    sessions.samlLinks.set(OTHER_SESSION, 'link-nord');

    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
    await start.execute({ actorUserId: user.id, sessionId: OTHER_SESSION, attemptSequence: null });

    expect(flows.flowsOf(SESSION)[0]?.snapshot.connection).toEqual(SUD);
    expect(flows.flowsOf(SESSION)[0]?.reauthentication?.linkId).toBe('link-sud');
    expect(flows.flowsOf(OTHER_SESSION)[0]?.reauthentication?.linkId).toBe('link-nord');
    expect(find.mock.calls.map(([organizationId]) => organizationId)).toEqual([
      SUD.organizationId,
      NORD.organizationId,
    ]);
  });

  it('fails closed when the membership of the session link cannot be read, without falling back', async () => {
    flows.seedLink({ id: 'link-sud', userId: user.id, connection: SUD }, 'member-sud');
    sessions.samlLinks.set(SESSION, 'link-sud');
    find.mockRejectedValueOnce(new Error('organization-service is down'));

    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toBeInstanceOf(MembershipUnverifiable);
    expect(find).toHaveBeenCalledOnce();
    expect(flows.state.flows).toHaveLength(0);
  });

  it('falls back to the most recent link once the session link is confirmed ineligible', async () => {
    flows.seedLink({ id: 'link-sud', userId: user.id, connection: SUD }, 'member-sud');
    sessions.samlLinks.set(SESSION, 'link-sud');
    find.mockResolvedValueOnce(null);
    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
    expect(flows.flowsOf(SESSION)[0]?.reauthentication?.linkId).toBe('link-nord');

    flows.revoke('link-nord');
    sessions.samlLinks.set(OTHER_SESSION, 'link-nord');
    await start.execute({ actorUserId: user.id, sessionId: OTHER_SESSION, attemptSequence: null });
    expect(flows.flowsOf(OTHER_SESSION)[0]?.reauthentication?.linkId).toBe('link-sud');
  });

  it('answers that the SSO confirmation failed, without a flow, when every link fails the authoritative check', async () => {
    flows.seedLink({ id: 'link-sud', userId: user.id, connection: SUD }, 'member-sud');
    find.mockResolvedValue(null);

    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
    expect(find).toHaveBeenCalledTimes(2);
    expect(flows.state.flows).toHaveLength(0);
  });

  it('answers that the SSO confirmation failed when the confirmed member no longer holds under the locks', async () => {
    find.mockResolvedValueOnce({ organizationId: NORD.organizationId, memberId: 'new-member' });

    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).rejects.toMatchObject({ refusal: { reason: 'sso-reauthentication-failed' } });
    expect(flows.state.flows).toHaveLength(0);
  });

  it('answers the current methods when they changed while the links were checked', async () => {
    find.mockImplementationOnce(() => {
      // The link is revoked meanwhile: the account no longer confirms at its company SSO.
      flows.revoke('link-nord');
      return Promise.resolve(null);
    });

    const refused: unknown = await start
      .execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null })
      .catch((error: unknown) => error);

    expect(refused).toMatchObject({ refusal: { reason: 'reauthentication-required' } });
    expect(refused).not.toMatchObject({ refusal: { methods: ['sso'] } });
    expect(flows.state.flows).toHaveLength(0);
  });

  it('answers unavailable and replaces nothing when the identity provider request cannot be built', async () => {
    await start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null });
    authorizationUrl.mockRejectedValueOnce(new Error('metadata unavailable'));

    await expect(
      start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
    ).resolves.toEqual({
      kind: 'unavailable',
    });
    expect(flows.flowsOf(SESSION).map((flow) => flow.snapshot.stateHash)).toEqual([
      digest('state-1'),
    ]);
  });

  it('issues the flow at the IssueInstant of its AuthnRequest, whatever the insert takes', async () => {
    const requestedAt = new Date('2026-12-09T10:00:02.345Z');
    authorizationUrl.mockImplementationOnce((requestId) => {
      // The request is built 2.345 seconds after the locks, then three more seconds pass.
      clock.advance(2_345);
      const built = {
        url: new URL(`https://idp.ateliernord.example/sso?id=${requestId}`),
        issuedAt: clock.now(),
      };
      clock.advance(3_000);
      return Promise.resolve(built);
    });

    const started = await start.execute({
      actorUserId: user.id,
      sessionId: SESSION,
      attemptSequence: null,
    });

    const [flow] = flows.flowsOf(SESSION);
    expect(flow?.snapshot.issuedAtMs).toBe(requestedAt.getTime());
    expect(started).toMatchObject({
      kind: 'started',
      expiresAt: new Date(requestedAt.getTime() + 10 * 60_000),
    });
  });

  it('refuses to persist an IssueInstant outside the build of its request', async () => {
    for (const shift of [-1, 1]) {
      authorizationUrl.mockImplementationOnce((requestId) =>
        Promise.resolve({
          url: new URL(`https://idp.ateliernord.example/sso?id=${requestId}`),
          issuedAt: new Date(clock.now().getTime() + shift),
        }),
      );

      await expect(
        start.execute({ actorUserId: user.id, sessionId: SESSION, attemptSequence: null }),
      ).resolves.toEqual({
        kind: 'unavailable',
      });
    }
    expect(flows.state.flows).toHaveLength(0);
  });
});
