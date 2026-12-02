import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthenticationPolicy } from '../../../../../domain/aggregates/authentication-policy/authentication-policy.aggregate.js';
import { Session } from '../../../../../domain/aggregates/session/session.aggregate.js';
import type { ActiveMembership } from '../../../../models/session/active-membership.model.js';
import type { OpenSessionOutput } from '../open-session/open-session.output.js';
import { OpenSession } from '../open-session/open-session.use-case.js';
import { RevokeSession } from '../revoke-session/revoke-session.use-case.js';
import { SwitchSessionOrganization } from '../switch-session-organization/switch-session-organization.use-case.js';
import {
  FakeActiveMemberships,
  FakeDeviceReader,
  FakeSessionTokens,
  FixedClock,
  InMemorySessions,
} from '../sessions.fixture.js';
import { IntrospectToken } from './introspect-token.use-case.js';

/**
 * Constant CAMILLE_ID
 *
 * @description
 * Id of the account of Camille Martin.
 *
 * @type {string}
 */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/**
 * Constant HOUR
 *
 * @description
 * One hour, in milliseconds.
 *
 * @type {number}
 */
const HOUR: number = 60 * 60_000;

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const MEMBER_ID = '019a6b10-0000-7000-8000-000000000001';
const ANOTHER_ORGANIZATION = '019a6b10-0000-7000-8000-000000000004';
const EVERY_SCOPE = ['tasks:read', 'tasks:write', 'members:read', 'webhooks:manage'];

describe('IntrospectToken', () => {
  let store: InMemorySessions;
  let clock: FixedClock;
  let introspect: IntrospectToken;
  let opened: OpenSessionOutput;
  let memberships: FakeActiveMemberships;
  let tokens: FakeSessionTokens;

  beforeEach(async () => {
    store = new InMemorySessions();
    clock = new FixedClock('2026-11-08T13:07:00Z');
    tokens = new FakeSessionTokens();
    memberships = new FakeActiveMemberships();
    introspect = new IntrospectToken(store, tokens, memberships, clock);
    opened = await new OpenSession(
      store,
      tokens,
      new FakeDeviceReader(),
      memberships,
      clock,
    ).execute({
      userId: CAMILLE_ID,
      persistent: false,
      client: { ipAddress: '86.247.12.30', userAgent: null },
      authentication: 'password',
      newDeviceNotice: null,
    });
  });

  it('answers an active session with its subject and its absolute expiry', async () => {
    await expect(introspect.execute({ token: opened.token })).resolves.toEqual({
      active: true,
      tokenType: 'session',
      sessionId: opened.id,
      userId: CAMILLE_ID,
      organizationId: null,
      role: null,
      scopes: EVERY_SCOPE,
      expiresAt: new Date('2026-12-08T13:07:00Z'),
      withheldOrganizationId: null,
    });
  });

  it('stops a SAML session when its originating membership was revoked', async () => {
    memberships.join(CAMILLE_ID, {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'admin',
    });
    store.choices.set(CAMILLE_ID, ATELIER_NORD);
    const samlSession = await new OpenSession(
      store,
      tokens,
      new FakeDeviceReader(),
      memberships,
      clock,
    ).execute({
      userId: CAMILLE_ID,
      persistent: false,
      client: { ipAddress: '86.247.12.30', userAgent: null },
      authentication: null,
      newDeviceNotice: null,
      samlMembership: { organizationId: ANOTHER_ORGANIZATION, memberId: 'original-member' },
    });
    let resolveSelected: (proof: ActiveMembership) => void = () => undefined;
    const selected = new Promise<ActiveMembership>((resolve) => {
      resolveSelected = resolve;
    });
    const authority = {
      find: vi.fn((organizationId: string) =>
        organizationId === ATELIER_NORD ? selected : Promise.resolve(null),
      ),
    };
    const current = new IntrospectToken(store, tokens, memberships, clock, authority);
    const result = current.execute({ token: samlSession.token });
    try {
      await vi.waitFor(() => {
        expect(authority.find).toHaveBeenCalledWith(ATELIER_NORD, CAMILLE_ID);
        expect(authority.find).toHaveBeenCalledWith(ANOTHER_ORGANIZATION, CAMILLE_ID);
      });
    } finally {
      resolveSelected({ organizationId: ATELIER_NORD, memberId: MEMBER_ID, role: 'admin' });
    }
    await expect(result).resolves.toEqual({ active: false });
  });

  it('answers the current organization and the role of the account there', async () => {
    memberships.join(CAMILLE_ID, {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'admin',
    });
    await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
      actorUserId: CAMILLE_ID,
      sessionId: opened.id,
      organizationId: ATELIER_NORD,
    });
    memberships.join(CAMILLE_ID, {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'guest',
    });

    await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
      active: true,
      organizationId: ATELIER_NORD,
      role: 'guest',
      scopes: EVERY_SCOPE,
    });
  });

  it('withholds the organization of an admin without two-step verification once the policy requires it, keeping the scopes', async () => {
    memberships.join(CAMILLE_ID, {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'admin',
    });
    await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
      actorUserId: CAMILLE_ID,
      sessionId: opened.id,
      organizationId: ATELIER_NORD,
    });
    store.policies.set(
      ATELIER_NORD,
      AuthenticationPolicy.defaultFor(ATELIER_NORD).apply({
        twoStepVerificationRequiredFor: 'admins',
      }),
    );

    await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
      active: true,
      organizationId: null,
      role: null,
      scopes: EVERY_SCOPE,
      withheldOrganizationId: ATELIER_NORD,
    });
    store.enrollments.add(CAMILLE_ID);
    await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
      organizationId: ATELIER_NORD,
      role: 'admin',
      withheldOrganizationId: null,
    });
  });

  it('closes a session after the inactivity of the policy of its organization', async () => {
    memberships.join(CAMILLE_ID, {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'admin',
    });
    await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
      actorUserId: CAMILLE_ID,
      sessionId: opened.id,
      organizationId: ATELIER_NORD,
    });
    store.policies.set(
      ATELIER_NORD,
      AuthenticationPolicy.defaultFor(ATELIER_NORD).apply({ sessionInactivityTimeoutMinutes: 60 }),
    );
    clock.advance(HOUR);

    await expect(introspect.execute({ token: opened.token })).resolves.toEqual({ active: false });
  });

  it('answers no organization once the account was removed from it, even if it joined again', async () => {
    memberships.join(CAMILLE_ID, {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'member',
    });
    await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
      actorUserId: CAMILLE_ID,
      sessionId: opened.id,
      organizationId: ATELIER_NORD,
    });

    memberships.remove(CAMILLE_ID, ATELIER_NORD);
    await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
      active: true,
      organizationId: null,
      role: null,
    });

    memberships.join(CAMILLE_ID, {
      memberId: '019a6b10-0000-7000-8000-000000000002',
      organizationId: ATELIER_NORD,
      role: 'member',
    });
    await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
      active: true,
      organizationId: null,
      role: null,
    });
  });

  it('answers inactive for a malformed or unknown token', async () => {
    await expect(introspect.execute({ token: 'short' })).resolves.toEqual({ active: false });
    await expect(introspect.execute({ token: 'U'.repeat(43) })).resolves.toEqual({
      active: false,
    });
  });

  it('counts an active answer as activity, written at most once a minute', async () => {
    clock.advance(30_000);
    await introspect.execute({ token: opened.token });
    expect(store.activityWrites).toBe(0);

    clock.advance(11 * HOUR);
    await introspect.execute({ token: opened.token });
    await introspect.execute({ token: opened.token });
    expect(store.activityWrites).toBe(1);

    clock.advance(11 * HOUR);
    await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
      active: true,
    });
  });

  it('answers inactive after 12 hours without activity', async () => {
    clock.advance(12 * HOUR);

    await expect(introspect.execute({ token: opened.token })).resolves.toEqual({ active: false });
  });

  it('answers inactive once the session is revoked', async () => {
    await new RevokeSession(store, clock).execute({
      actorUserId: CAMILLE_ID,
      sessionId: opened.id,
    });

    await expect(introspect.execute({ token: opened.token })).resolves.toEqual({ active: false });
  });

  describe('member activity', () => {
    const membership = {
      memberId: MEMBER_ID,
      organizationId: ATELIER_NORD,
      role: 'member',
    } as const;

    /** The window Camille Martin recorded first, the one of 13:07 on 8 November. */
    const firstWindow = {
      organizationId: ATELIER_NORD,
      memberId: MEMBER_ID,
      userId: CAMILLE_ID,
      lastActiveAt: new Date('2026-11-08T13:05:00Z'),
      version: 1,
    } as const;

    beforeEach(async () => {
      store.databaseClock = clock;
      introspect = new IntrospectToken(store, tokens, memberships, clock, null, true);
      memberships.join(CAMILLE_ID, membership);
      await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
        actorUserId: CAMILLE_ID,
        sessionId: opened.id,
        organizationId: ATELIER_NORD,
      });
    });

    it('records a marked request of a member once per five-minute window, with its event', async () => {
      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).resolves.toMatchObject({ active: true, organizationId: ATELIER_NORD, role: 'member' });
      clock.advance(2 * 60_000 + 59_999);
      await introspect.execute({ token: opened.token, recordActivity: true });

      expect(store.activityEvents).toEqual([firstWindow]);
      expect(store.activityWindows.get(`${ATELIER_NORD}/${MEMBER_ID}`)).toEqual(firstWindow);
    });

    it('records the next window with the next version of the membership', async () => {
      await introspect.execute({ token: opened.token, recordActivity: true });
      clock.advance(3 * 60_000);
      await introspect.execute({ token: opened.token, recordActivity: true });
      clock.advance(31 * 60_000);
      await introspect.execute({ token: opened.token, recordActivity: true });

      expect(store.activityEvents).toEqual([
        firstWindow,
        { ...firstWindow, lastActiveAt: new Date('2026-11-08T13:10:00Z'), version: 2 },
        { ...firstWindow, lastActiveAt: new Date('2026-11-08T13:40:00Z'), version: 3 },
      ]);
    });

    it('records nothing without the marker, and answers the same', async () => {
      const unmarked = await introspect.execute({ token: opened.token });
      const declined = await introspect.execute({ token: opened.token, recordActivity: false });
      const marked = await introspect.execute({ token: opened.token, recordActivity: true });

      expect(unmarked).toEqual(marked);
      expect(declined).toEqual(marked);
      expect(store.activityEvents).toEqual([firstWindow]);
    });

    it('records nothing for a session without an organization or with a withheld one', async () => {
      const other = await new OpenSession(
        store,
        tokens,
        new FakeDeviceReader(),
        memberships,
        clock,
      ).execute({
        userId: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31',
        persistent: false,
        client: { ipAddress: '86.247.12.30', userAgent: null },
        authentication: 'password',
        newDeviceNotice: null,
      });
      await expect(
        introspect.execute({ token: other.token, recordActivity: true }),
      ).resolves.toMatchObject({ active: true, organizationId: null });
      store.policies.set(
        ATELIER_NORD,
        AuthenticationPolicy.defaultFor(ATELIER_NORD).apply({
          twoStepVerificationRequiredFor: 'everyone',
        }),
      );
      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).resolves.toMatchObject({ organizationId: null, withheldOrganizationId: ATELIER_NORD });

      expect(store.activityEvents).toEqual([]);
      expect(store.activityWindows.size).toBe(0);
    });

    it('records nothing for a membership that is no longer the one of the session', async () => {
      memberships.join(CAMILLE_ID, {
        ...membership,
        memberId: '019a6b10-0000-7000-8000-000000000002',
      });

      await introspect.execute({ token: opened.token, recordActivity: true });

      expect(store.activityEvents).toEqual([]);
    });

    it('leaves the window, its event and the session activity unrecorded when the transaction fails', async () => {
      clock.advance(60_000);
      store.failActivityEvent = true;

      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).rejects.toThrow('The outbox refused the event.');
      expect(store.activityWindows.size).toBe(0);
      expect(store.activityEvents).toEqual([]);
      expect(store.activityWrites).toBe(0);

      store.failActivityEvent = false;
      await introspect.execute({ token: opened.token, recordActivity: true });
      expect(store.activityEvents).toEqual([firstWindow]);
      expect(store.activityWrites).toBe(1);
    });

    it('records the membership of the current proof of the authority', async () => {
      const find = vi.fn(() => Promise.resolve<ActiveMembership | null>(membership));
      introspect = new IntrospectToken(store, tokens, memberships, clock, { find }, true);

      await introspect.execute({ token: opened.token, recordActivity: true });
      find.mockResolvedValueOnce(null);
      clock.advance(5 * 60_000);
      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).resolves.toMatchObject({ organizationId: null });

      expect(store.activityEvents).toEqual([firstWindow]);
    });

    it('records nothing while member activity is switched off, and answers the same', async () => {
      const switchedOff = new IntrospectToken(store, tokens, memberships, clock);

      const marked = await switchedOff.execute({ token: opened.token, recordActivity: true });

      expect(marked).toEqual(await introspect.execute({ token: opened.token }));
      expect(store.activityEvents).toEqual([]);
      expect(store.activityWindows.size).toBe(0);
    });

    /**
     * Makes the locked read of the session answer what a concurrent transaction committed between
     * the read of the introspection and the lock.
     *
     * @param change - The session as the lock finds it, from the one stored.
     * @returns How many times the session was locked.
     */
    function onLock(change: (stored: Session | null) => Session | null = (stored) => stored): {
      count: number;
    } {
      const locks = { count: 0 };
      vi.spyOn(store, 'run').mockImplementation((work) =>
        InMemorySessions.prototype.run.call(store, (transaction) =>
          work({
            ...transaction,
            sessions: {
              ...transaction.sessions,
              findForUpdate: async (id: string) => {
                locks.count += 1;
                return change(await transaction.sessions.findForUpdate(id));
              },
            },
          }),
        ),
      );
      return locks;
    }

    it('takes no lock on the session for a window already recorded', async () => {
      await introspect.execute({ token: opened.token, recordActivity: true });
      const locks = onLock();

      clock.advance(60_000);
      await introspect.execute({ token: opened.token, recordActivity: true });
      expect(locks.count).toBe(0);
      clock.advance(4 * 60_000);
      await introspect.execute({ token: opened.token, recordActivity: true });
      expect(locks.count).toBe(1);
      expect(store.activityEvents).toHaveLength(2);
    });

    it('answers inactive and records nothing when the locked session was revoked or deleted', async () => {
      onLock(() => null);

      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).resolves.toEqual({ active: false });
      expect(store.activityWindows.size).toBe(0);
      expect(store.activityEvents).toEqual([]);
    });

    it('answers no organization and records nothing when the locked session left it', async () => {
      onLock((stored) =>
        stored === null
          ? null
          : Session.restore({ ...stored.snapshot, organizationId: null, memberId: null }),
      );

      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).resolves.toMatchObject({ active: true, organizationId: null, role: null });
      expect(store.activityWindows.size).toBe(0);
    });

    it('answers no organization and records nothing once the organization is deleted for good', async () => {
      memberships.deletedOrganizations.add(ATELIER_NORD);

      await expect(
        introspect.execute({ token: opened.token, recordActivity: true }),
      ).resolves.toMatchObject({
        active: true,
        organizationId: null,
        role: null,
        withheldOrganizationId: null,
      });
      expect(store.activityWindows.size).toBe(0);
      expect(store.activityEvents).toEqual([]);
    });
  });

  describe('with current membership proofs', () => {
    const proof = { memberId: MEMBER_ID, organizationId: ATELIER_NORD, role: 'guest' } as const;
    const find =
      vi.fn<(organizationId: string, userId: string) => Promise<ActiveMembership | null>>();

    beforeEach(async () => {
      find.mockReset();
      find.mockResolvedValue(proof);
      memberships.join(CAMILLE_ID, { ...proof, role: 'owner' });
      await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
        actorUserId: CAMILLE_ID,
        sessionId: opened.id,
        organizationId: ATELIER_NORD,
      });
      introspect = new IntrospectToken(store, tokens, memberships, clock, { find });
    });

    it('uses the current lower role even while the projection still grants ownership', async () => {
      await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
        active: true,
        organizationId: ATELIER_NORD,
        role: 'guest',
      });
      expect(find).toHaveBeenCalledExactlyOnceWith(ATELIER_NORD, CAMILLE_ID);
    });

    it('withholds the current organization when the proven role requires MFA', async () => {
      store.policies.set(
        ATELIER_NORD,
        AuthenticationPolicy.defaultFor(ATELIER_NORD).apply({
          twoStepVerificationRequiredFor: 'everyone',
        }),
      );
      await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
        active: true,
        organizationId: null,
        role: null,
        withheldOrganizationId: ATELIER_NORD,
      });
    });

    it.each([
      ['removal', null],
      ['rejoining', { ...proof, memberId: '019a6b10-0000-7000-8000-000000000002' }],
    ] as const)('drops the original member scope after %s', async (_case, membership) => {
      find.mockResolvedValueOnce(membership);
      await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
        active: true,
        organizationId: null,
        role: null,
      });
    });

    it('propagates an unavailable authority and uses the intact selection on recovery', async () => {
      const unavailable = new Error('organization.unavailable');
      find.mockRejectedValueOnce(unavailable);
      clock.advance(60_000);
      await expect(introspect.execute({ token: opened.token })).rejects.toBe(unavailable);
      expect(store.activityWrites).toBe(0);
      await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
        active: true,
        organizationId: ATELIER_NORD,
        role: 'guest',
      });
    });

    it('does not lend an old proof to a concurrent selection', async () => {
      const next = {
        organizationId: ANOTHER_ORGANIZATION,
        memberId: '019a6b10-0000-7000-8000-000000000005',
        role: 'guest',
      } as const;
      memberships.join(CAMILLE_ID, next);
      find.mockImplementationOnce(async () => {
        await new SwitchSessionOrganization(store, memberships, clock, memberships).execute({
          actorUserId: CAMILLE_ID,
          sessionId: opened.id,
          organizationId: ANOTHER_ORGANIZATION,
        });
        return proof;
      });
      await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
        active: true,
        organizationId: null,
        role: null,
      });
      find.mockResolvedValueOnce(next);
      await expect(introspect.execute({ token: opened.token })).resolves.toMatchObject({
        active: true,
        organizationId: ANOTHER_ORGANIZATION,
      });
    });

    it('rejects a local revocation during the authority request', async () => {
      find.mockImplementationOnce(async () => {
        await new RevokeSession(store, clock).execute({
          actorUserId: CAMILLE_ID,
          sessionId: opened.id,
        });
        return proof;
      });
      await expect(introspect.execute({ token: opened.token })).resolves.toEqual({ active: false });
    });
  });
});
