import { beforeEach, describe, expect, it } from 'vitest';

import type { SessionState } from '../../../../../domain/value-objects/session/session-state.value-object.js';
import { FixedClock, InMemorySessions } from '../sessions.fixture.js';
import { ClearOrganizationSessions } from './clear-organization-sessions.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const STUDIO_SUD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b40';
const CAMILLE_ID = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const LEA_ID = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';
const NOW = new Date('2026-12-02T10:00:00Z');
const DELETION = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f11';

/** Stores a session of the person acting on an organization through a membership. */
function put(
  store: InMemorySessions,
  index: number,
  userId: string,
  organizationId: string | null,
  changes: Partial<SessionState> = {},
): string {
  const id = `019a6a2e-4b1c-7d3e-8f5a-${String(index).padStart(12, '0')}`;
  store.sessions.set(id, {
    state: {
      id,
      userId,
      persistent: false,
      lastActiveAt: NOW,
      expiresAt: new Date(NOW.getTime() + 30 * 24 * 60 * 60_000),
      revokedAt: null,
      organizationId,
      memberId:
        organizationId === null
          ? null
          : `019a6b10-0000-7000-8000-${String(index).padStart(12, '0')}`,
      version: 2,
      signedInAt: NOW,
      authenticatedAt: NOW,
      twoStepAuthenticatedAt: null,
      inactivityTimeoutMinutes: 60,
      ...changes,
    },
    origin: {
      tokenHash: `hash:${id}`,
      ipAddress: '192.0.2.14',
      userAgent: null,
      device: { type: 'desktop', browser: null, browserVersion: null, os: null, osVersion: null },
    },
  });
  return id;
}

describe('ClearOrganizationSessions', () => {
  let store: InMemorySessions;
  let clear: ClearOrganizationSessions;

  beforeEach(() => {
    store = new InMemorySessions();
    clear = new ClearOrganizationSessions(store, new FixedClock(NOW.toISOString()));
  });

  it('makes every unended session acting on the organization leave it, each with its event', async () => {
    const camille = put(store, 1, CAMILLE_ID, ATELIER_NORD);
    const lea = put(store, 2, LEA_ID, ATELIER_NORD);
    const elsewhere = put(store, 3, LEA_ID, STUDIO_SUD);
    const revoked = put(store, 4, CAMILLE_ID, ATELIER_NORD, { revokedAt: NOW, version: 3 });

    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 100 }),
    ).resolves.toBe(2);

    for (const id of [camille, lea]) {
      expect(store.sessions.get(id)?.state).toMatchObject({
        organizationId: null,
        memberId: null,
        version: 3,
      });
    }
    expect(store.organizationChanges.map((session) => session.id)).toEqual([camille, lea]);
    expect(store.sessions.get(elsewhere)?.state.organizationId).toBe(STUDIO_SUD);
    expect(store.sessions.get(revoked)?.state).toMatchObject({
      organizationId: ATELIER_NORD,
      version: 3,
    });
  });

  it('leaves a session already ended by the inactivity of the organization untouched', async () => {
    const idleSince = new Date(NOW.getTime() - 13 * 60 * 60_000);
    const idle = put(store, 1, CAMILLE_ID, ATELIER_NORD, { lastActiveAt: idleSince });

    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 100 }),
    ).resolves.toBe(0);

    expect(store.sessions.get(idle)?.state).toMatchObject({
      organizationId: ATELIER_NORD,
      inactivityTimeoutMinutes: 60,
      lastActiveAt: idleSince,
      version: 2,
    });
    expect(store.organizationChanges).toHaveLength(0);
  });

  it('skips on a retry a session cleared for the deletion that chose the organization again since', async () => {
    const camille = put(store, 1, CAMILLE_ID, ATELIER_NORD);
    await clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 100 });
    const left = store.sessions.get(camille);
    if (left !== undefined) {
      store.sessions.set(camille, {
        ...left,
        state: { ...left.state, organizationId: ATELIER_NORD, memberId: left.state.id, version: 4 },
      });
    }

    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 100 }),
    ).resolves.toBe(0);
    expect(store.sessions.get(camille)?.state).toMatchObject({
      organizationId: ATELIER_NORD,
      version: 4,
    });
    expect(store.deletionClearances).toEqual(new Set([`${DELETION}/${camille}`]));
  });

  it('clears by bounded batches and changes nothing once none is left', async () => {
    put(store, 1, CAMILLE_ID, ATELIER_NORD);
    put(store, 2, LEA_ID, ATELIER_NORD);

    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 1 }),
    ).resolves.toBe(1);
    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 1 }),
    ).resolves.toBe(1);
    await expect(
      clear.execute({ organizationId: ATELIER_NORD, deletionId: DELETION, limit: 1 }),
    ).resolves.toBe(0);
    expect(store.organizationChanges).toHaveLength(2);
  });
});
