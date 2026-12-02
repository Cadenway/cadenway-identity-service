import { beforeEach, describe, expect, it } from 'vitest';

import type { SessionState } from '../../../../../domain/value-objects/session/session-state.value-object.js';
import { FixedClock, InMemorySessions } from '../sessions.fixture.js';
import { EndOrganizationSessions } from './end-organization-sessions.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const CAMILLE_ID = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const NOW = new Date('2027-01-01T10:00:00Z');

/** Stores a session of Camille Martin acting on Atelier Nord. */
function put(store: InMemorySessions, index: number, changes: Partial<SessionState> = {}): string {
  const id = `019a6a2e-4b1c-7d3e-8f5a-${String(index).padStart(12, '0')}`;
  store.sessions.set(id, {
    state: {
      id,
      userId: CAMILLE_ID,
      persistent: false,
      lastActiveAt: NOW,
      expiresAt: new Date(NOW.getTime() + 30 * 24 * 60 * 60_000),
      revokedAt: null,
      organizationId: ATELIER_NORD,
      memberId: `019a6b10-0000-7000-8000-${String(index).padStart(12, '0')}`,
      version: 2,
      signedInAt: NOW,
      authenticatedAt: NOW,
      twoStepAuthenticatedAt: null,
      inactivityTimeoutMinutes: 720,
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

describe('EndOrganizationSessions', () => {
  let store: InMemorySessions;
  let end: EndOrganizationSessions;

  beforeEach(() => {
    store = new InMemorySessions();
    end = new EndOrganizationSessions(store, new FixedClock(NOW.toISOString()));
  });

  it('closes an idle session for good and makes an open one leave the organization', async () => {
    const idle = put(store, 1, { lastActiveAt: new Date(NOW.getTime() - 13 * 60 * 60_000) });
    const open = put(store, 2);

    await expect(end.execute({ organizationId: ATELIER_NORD, limit: 100 })).resolves.toBe(2);

    expect(store.sessions.get(idle)?.state).toMatchObject({
      revokedAt: NOW,
      organizationId: ATELIER_NORD,
      version: 3,
    });
    expect(store.sessions.get(open)?.state).toMatchObject({
      revokedAt: null,
      organizationId: null,
      version: 3,
    });
    expect(store.organizationChanges.map((session) => session.id)).toEqual([open]);
    expect(store.revoked).toEqual([]);
    await expect(end.execute({ organizationId: ATELIER_NORD, limit: 100 })).resolves.toBe(0);
  });
});
