import { describe, expect, it } from 'vitest';

import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import type { StatusMessageDraft } from '../../value-objects/status-message/status-message-draft.value-object.js';
import type { StatusMessageSave } from '../../value-objects/status-message/status-message-save.value-object.js';
import { StatusMessage } from '../../value-objects/status-message/status-message.value-object.js';
import { AccountStatusMessage } from './account-status-message.aggregate.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** When the specs save or clear the message. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

/** "En réunion" for 1 hour, saved at `NOW`. */
const IN_A_MEETING: StatusMessage = StatusMessage.of({
  icon: 'users',
  text: 'En réunion',
  clearAfter: '1-hour',
  clearsAt: new Date('2026-11-24T10:00:00Z'),
});

/** "Télétravail" for the rest of the day in Paris, saved at `NOW`. */
const REMOTE_TODAY: StatusMessage = StatusMessage.of({
  icon: 'house',
  text: 'Télétravail',
  clearAfter: 'today',
  clearsAt: new Date('2026-11-24T23:00:00Z'),
});

/** The status message of Camille's account, in Europe/Paris, at a version. */
function camille(message: StatusMessage | null, version: number): AccountStatusMessage {
  return AccountStatusMessage.restore({
    userId: CAMILLE_ID,
    timeZone: 'Europe/Paris',
    message,
    version,
  });
}

describe('AccountStatusMessage', () => {
  describe('restore', () => {
    it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])('refuses the version %d', (version: number) => {
      expect(() => camille(null, version)).toThrow(InvalidStatusMessageError);
    });

    it('refuses a stored message at version 0, before any change', () => {
      expect(() => camille(IN_A_MEETING, 0)).toThrow(InvalidStatusMessageError);
    });

    it('starts at version 0 without a message and keeps the account id in lowercase', () => {
      const restored: AccountStatusMessage = AccountStatusMessage.restore({
        userId: CAMILLE_ID.toUpperCase(),
        timeZone: 'Europe/Paris',
        message: null,
        version: 0,
      });

      expect(restored.userId).toBe(CAMILLE_ID);
      expect(restored.version).toBe(0);
      expect(restored.timeZone).toBe('Europe/Paris');
    });
  });

  describe('expiry is computed, not stored', () => {
    it('reads a stored message until its clearsAt instant, then none, at the same version', () => {
      const stored: AccountStatusMessage = camille(IN_A_MEETING, 4);

      expect(stored.currentAt(NOW)).toBe(IN_A_MEETING);
      expect(stored.currentAt(new Date('2026-11-24T10:00:00Z'))).toBeNull();
      expect(stored.stored).toBe(IN_A_MEETING);
      expect(stored.version).toBe(4);
    });
  });

  describe('set', () => {
    const draft: StatusMessageDraft = { icon: 'users', text: ' En réunion ', clearAfter: '1-hour' };

    it('sets a first message with version 1, clearsAt computed from the clock, and its fact', () => {
      const save: StatusMessageSave = camille(null, 0).set(draft, NOW);

      expect(save.saved).toEqual(IN_A_MEETING.snapshot);
      expect(save.statusMessage.version).toBe(1);
      expect(save.statusMessage.stored?.equals(IN_A_MEETING)).toBe(true);
      expect(save.changed).toEqual({
        userId: CAMILLE_ID,
        version: 1,
        statusMessage: IN_A_MEETING.snapshot,
      });
    });

    it('computes today in the time zone of the profile', () => {
      const save: StatusMessageSave = AccountStatusMessage.restore({
        userId: CAMILLE_ID,
        timeZone: 'America/Montreal',
        message: null,
        version: 0,
      }).set({ icon: 'house', text: 'Télétravail', clearAfter: 'today' }, NOW);

      expect(save.saved.clearsAt).toEqual(new Date('2026-11-25T05:00:00Z'));
    });

    it('changes nothing for a save equal to the current message: same version, no fact', () => {
      const current: AccountStatusMessage = camille(REMOTE_TODAY, 3);
      const later: Date = new Date('2026-11-24T15:00:00Z');

      const save: StatusMessageSave = current.set(
        { icon: 'house', text: 'Télétravail  ', clearAfter: 'today' },
        later,
      );

      expect(save.changed).toBeNull();
      expect(save.statusMessage).toBe(current);
      expect(save.statusMessage.version).toBe(3);
      expect(save.saved).toEqual(REMOTE_TODAY.snapshot);
    });

    it.each([
      ['another pictogram', { icon: 'chat', text: 'En réunion', clearAfter: '1-hour' }],
      ['another text', { icon: 'users', text: 'En revue', clearAfter: '1-hour' }],
      ['another choice', { icon: 'users', text: 'En réunion', clearAfter: '4-hours' }],
    ] as const)('moves the version for %s', (_case: string, other: StatusMessageDraft) => {
      expect(camille(IN_A_MEETING, 4).set(other, NOW).changed?.version).toBe(5);
    });

    it('moves the version for the same choice saved later, whose clearsAt differs', () => {
      const save: StatusMessageSave = camille(IN_A_MEETING, 4).set(
        draft,
        new Date('2026-11-24T09:10:00Z'),
      );

      expect(save.changed?.version).toBe(5);
      expect(save.saved.clearsAt).toEqual(new Date('2026-11-24T10:10:00Z'));
    });

    it('saves again a message equal to an expired one as a change', () => {
      const afterExpiry: Date = new Date('2026-11-24T11:00:00Z');

      const save: StatusMessageSave = camille(IN_A_MEETING, 4).set(draft, afterExpiry);

      expect(save.changed?.version).toBe(5);
      expect(save.saved.clearsAt).toEqual(new Date('2026-11-24T12:00:00Z'));
    });

    it('never touches the account version: the fact carries the status message version only', () => {
      const save: StatusMessageSave = camille(null, 0).set(draft, NOW);

      expect(Object.keys(save.changed ?? {})).toEqual(['userId', 'version', 'statusMessage']);
    });

    it('refuses to move past the largest safe version', () => {
      expect(() => camille(IN_A_MEETING, Number.MAX_SAFE_INTEGER).clear(NOW)).toThrow(
        InvalidStatusMessageError,
      );
    });
  });

  describe('an unreadable stored message', () => {
    /** Camille's row, holding a message that breaks a rule, at version 5. */
    function unreadable(): AccountStatusMessage {
      return AccountStatusMessage.restore({
        userId: CAMILLE_ID,
        timeZone: 'Europe/Paris',
        message: null,
        unreadable: true,
        version: 5,
      });
    }

    it('reads as absent at its version', () => {
      expect(unreadable().currentAt(NOW)).toBeNull();
      expect(unreadable().unreadable).toBe(true);
      expect(unreadable().version).toBe(5);
    });

    it('is removed by a clear, with the next version and a null fact', () => {
      const change = unreadable().clear(NOW);

      expect(change.statusMessage.version).toBe(6);
      expect(change.statusMessage.unreadable).toBe(false);
      expect(change.statusMessage.stored).toBeNull();
      expect(change.changed).toEqual({ userId: CAMILLE_ID, version: 6, statusMessage: null });
    });

    it('is replaced by a save, with the next version', () => {
      const save = unreadable().set(
        { icon: 'users', text: 'En réunion', clearAfter: '1-hour' },
        NOW,
      );

      expect(save.changed?.version).toBe(6);
      expect(save.statusMessage.unreadable).toBe(false);
      expect(save.statusMessage.stored?.equals(IN_A_MEETING)).toBe(true);
    });

    it('cannot be restored together with a readable message', () => {
      expect(() =>
        AccountStatusMessage.restore({
          userId: CAMILLE_ID,
          timeZone: 'Europe/Paris',
          message: IN_A_MEETING,
          unreadable: true,
          version: 5,
        }),
      ).toThrow(InvalidStatusMessageError);
    });
  });

  describe('clear', () => {
    it('clears the current message with the next version and a null fact', () => {
      const change = camille(IN_A_MEETING, 2).clear(NOW);

      expect(change.statusMessage.version).toBe(3);
      expect(change.statusMessage.stored).toBeNull();
      expect(change.changed).toEqual({ userId: CAMILLE_ID, version: 3, statusMessage: null });
    });

    it('changes nothing without a message or once it expired, keeping the version', () => {
      const none: AccountStatusMessage = camille(null, 0);
      const expired: AccountStatusMessage = camille(IN_A_MEETING, 6);

      expect(none.clear(NOW)).toEqual({ statusMessage: none, changed: null });
      expect(expired.clear(new Date('2026-11-24T10:00:00Z'))).toEqual({
        statusMessage: expired,
        changed: null,
      });
    });
  });
});
