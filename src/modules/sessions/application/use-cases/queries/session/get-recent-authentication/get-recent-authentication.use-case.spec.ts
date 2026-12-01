import { beforeEach, describe, expect, it } from 'vitest';

import type { SessionState } from '../../../../../domain/value-objects/session/session-state.value-object.js';
import { FixedClock, InMemorySessions } from '../../../commands/session/sessions.fixture.js';
import { GetRecentAuthentication } from './get-recent-authentication.use-case.js';

/** Id of the account of Camille Martin. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** Id of the account of Inès Robert, another member of Atelier Nord. */
const INES_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** The instant of the specs. */
const NOW: Date = new Date('2026-11-08T10:00:00Z');

/**
 * Builds an instant some minutes before `NOW`.
 *
 * @param minutes - How many minutes before.
 * @returns The instant.
 */
function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60_000);
}

/**
 * Builds a session id of the specs.
 *
 * @param index - Its rank.
 * @returns The id.
 */
function sessionId(index: number): string {
  return `019a6a2e-4b1c-7d3e-8f5a-${String(index).padStart(12, '0')}`;
}

/**
 * Stores an open session signed in 4 minutes ago by a password, unless `changes` say otherwise.
 *
 * @param store - The fake sessions.
 * @param id - Id of the session.
 * @param userId - Its person.
 * @param changes - Members that differ.
 */
function put(
  store: InMemorySessions,
  id: string,
  userId: string,
  changes: Partial<SessionState> = {},
): void {
  const signedInAt: Date = minutesAgo(4);
  store.sessions.set(id, {
    state: {
      id,
      userId,
      persistent: false,
      lastActiveAt: signedInAt,
      expiresAt: new Date(signedInAt.getTime() + 30 * 24 * 60 * 60_000),
      revokedAt: null,
      organizationId: null,
      memberId: null,
      version: 1,
      signedInAt,
      authenticatedAt: signedInAt,
      twoStepAuthenticatedAt: null,
      inactivityTimeoutMinutes: 720,
      ...changes,
    },
    origin: {
      tokenHash: `hash:${id}`,
      ipAddress: '192.0.2.14',
      userAgent: null,
      device: {
        type: 'desktop',
        browser: 'Firefox',
        browserVersion: '132',
        os: 'Windows',
        osVersion: null,
      },
    },
  });
}

describe('GetRecentAuthentication', () => {
  let store: InMemorySessions;
  let clock: FixedClock;
  let read: GetRecentAuthentication;

  beforeEach(() => {
    store = new InMemorySessions();
    clock = new FixedClock(NOW.toISOString());
    read = new GetRecentAuthentication(store, clock);
  });

  it('answers the window of a session authenticated in the last 10 minutes', async () => {
    put(store, sessionId(1), CAMILLE_ID);

    await expect(read.execute({ userId: CAMILLE_ID, sessionId: sessionId(1) })).resolves.toEqual({
      status: 'recent',
      authenticatedAt: minutesAgo(4),
      expiresAt: new Date(minutesAgo(4).getTime() + 10 * 60_000),
    });
  });

  it('answers stale once the 10 minutes are over, or after the window ended', async () => {
    put(store, sessionId(1), CAMILLE_ID, { authenticatedAt: minutesAgo(10) });
    put(store, sessionId(2), CAMILLE_ID, { authenticatedAt: null });

    for (const id of [sessionId(1), sessionId(2)]) {
      await expect(read.execute({ userId: CAMILLE_ID, sessionId: id })).resolves.toEqual({
        status: 'stale',
        twoStepVerificationEnabled: false,
      });
    }
  });

  it('counts only a second factor for an account with two-step verification', async () => {
    store.enrollments.add(CAMILLE_ID);
    put(store, sessionId(1), CAMILLE_ID);
    put(store, sessionId(2), CAMILLE_ID, {
      authenticatedAt: minutesAgo(2),
      twoStepAuthenticatedAt: minutesAgo(2),
    });

    await expect(read.execute({ userId: CAMILLE_ID, sessionId: sessionId(1) })).resolves.toEqual({
      status: 'stale',
      twoStepVerificationEnabled: true,
    });
    await expect(read.execute({ userId: CAMILLE_ID, sessionId: sessionId(2) })).resolves.toEqual({
      status: 'recent',
      authenticatedAt: minutesAgo(2),
      expiresAt: new Date(minutesAgo(2).getTime() + 10 * 60_000),
    });
  });

  it('answers not found for a session of another person, an ended one and an unknown one', async () => {
    put(store, sessionId(1), INES_ID);
    put(store, sessionId(2), CAMILLE_ID, { revokedAt: minutesAgo(1) });

    for (const id of [sessionId(1), sessionId(2), sessionId(9)]) {
      await expect(read.execute({ userId: CAMILLE_ID, sessionId: id })).resolves.toEqual({
        status: 'not-found',
      });
    }
  });

  it('neither extends the window nor records an activity of the session', async () => {
    put(store, sessionId(1), CAMILLE_ID);
    const before: unknown = structuredClone(store.sessions.get(sessionId(1)));

    await read.execute({ userId: CAMILLE_ID, sessionId: sessionId(1) });

    expect(store.sessions.get(sessionId(1))).toEqual(before);
  });
});
