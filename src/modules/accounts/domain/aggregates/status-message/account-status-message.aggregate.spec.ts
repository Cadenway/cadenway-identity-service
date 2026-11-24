import { describe, expect, it } from 'vitest';

import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import { StatusMessageClearsAtPassedError } from '../../errors/status-message/status-message-clears-at-passed.error.js';
import type { StatusMessageChange } from '../../value-objects/status-message/status-message-change.value-object.js';
import { StatusMessage } from '../../value-objects/status-message/status-message.value-object.js';
import { AccountStatusMessage } from './account-status-message.aggregate.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** When the specs save or clear the message. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

/** "En réunion" until the end of the Sprint 14 review. */
const IN_REVIEW: StatusMessage = StatusMessage.of({
  icon: 'users',
  text: 'En réunion',
  clearsAt: new Date('2026-11-24T10:00:00Z'),
});

/** The status message of an account that never set one. */
function blank(): AccountStatusMessage {
  return AccountStatusMessage.restore({ userId: CAMILLE_ID, message: null, generation: 0 });
}

/** The status message of an account that stored one, at a generation. */
function stored(message: StatusMessage, generation: number): AccountStatusMessage {
  return AccountStatusMessage.restore({ userId: CAMILLE_ID, message, generation });
}

describe('AccountStatusMessage', () => {
  describe('restore', () => {
    it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
      'refuses the generation %d',
      (generation: number) => {
        expect(() =>
          AccountStatusMessage.restore({ userId: CAMILLE_ID, message: null, generation }),
        ).toThrow(InvalidStatusMessageError);
      },
    );

    it('refuses a stored message before any change', () => {
      expect(() => stored(IN_REVIEW, 0)).toThrow(InvalidStatusMessageError);
    });

    it('keeps the account id in lowercase', () => {
      expect(
        AccountStatusMessage.restore({
          userId: CAMILLE_ID.toUpperCase(),
          message: null,
          generation: 0,
        }).userId,
      ).toBe(CAMILLE_ID);
    });
  });

  describe('expiry is computed, not stored', () => {
    it('reads a stored message until its clearsAt instant', () => {
      expect(stored(IN_REVIEW, 1).currentAt(NOW)).toBe(IN_REVIEW);
    });

    it('reads no message from its clearsAt instant on', () => {
      const account: AccountStatusMessage = stored(IN_REVIEW, 1);

      expect(account.currentAt(new Date('2026-11-24T10:00:00Z'))).toBeNull();
      expect(account.stored).toBe(IN_REVIEW);
    });
  });

  describe('set', () => {
    it('sets a first message with generation 1 and its fact', () => {
      const change: StatusMessageChange = blank().set(IN_REVIEW, NOW);

      expect(change.statusMessage.currentAt(NOW)).toBe(IN_REVIEW);
      expect(change.statusMessage.generation).toBe(1);
      expect(change.changed).toEqual({
        userId: CAMILLE_ID,
        generation: 1,
        statusMessage: {
          icon: 'users',
          text: 'En réunion',
          clearsAt: new Date('2026-11-24T10:00:00Z'),
        },
      });
    });

    it('replaces a different current message with the next generation', () => {
      const lunch: StatusMessage = StatusMessage.of({
        icon: 'fork-knife',
        text: 'Repas',
        clearsAt: null,
      });
      const change: StatusMessageChange = stored(IN_REVIEW, 4).set(lunch, NOW);

      expect(change.statusMessage.generation).toBe(5);
      expect(change.changed).toEqual({
        userId: CAMILLE_ID,
        generation: 5,
        statusMessage: { icon: 'fork-knife', text: 'Repas', clearsAt: null },
      });
    });

    it('changes nothing for a message equal to the current one, its text trimmed', () => {
      const account: AccountStatusMessage = stored(IN_REVIEW, 3);
      const change: StatusMessageChange = account.set(
        StatusMessage.of({
          icon: 'users',
          text: '  En réunion ',
          clearsAt: new Date('2026-11-24T10:00:00Z'),
        }),
        NOW,
      );

      expect(change.statusMessage).toBe(account);
      expect(change.changed).toBeNull();
    });

    it.each([
      ['icon', { icon: 'chat', text: 'En réunion', clearsAt: new Date('2026-11-24T10:00:00Z') }],
      ['text', { icon: 'users', text: 'En revue', clearsAt: new Date('2026-11-24T10:00:00Z') }],
      ['clearsAt', { icon: 'users', text: 'En réunion', clearsAt: null }],
    ] as const)('changes the message when its %s differs', (_member, values) => {
      expect(stored(IN_REVIEW, 1).set(StatusMessage.of(values), NOW).changed?.generation).toBe(2);
    });

    it('sets again the values of an expired message as a change', () => {
      const after: Date = new Date('2026-11-24T10:30:00Z');
      const again: StatusMessage = StatusMessage.of({
        icon: 'users',
        text: 'En réunion',
        clearsAt: new Date('2026-11-24T11:00:00Z'),
      });

      expect(stored(IN_REVIEW, 1).set(again, after).changed?.generation).toBe(2);
    });

    it.each(['2026-11-24T09:00:00Z', '2026-11-24T08:59:59Z'])(
      'refuses a clearsAt of %s, not later than now',
      (clearsAt: string) => {
        expect(() =>
          blank().set(
            StatusMessage.of({ icon: 'coffee', text: 'Pause', clearsAt: new Date(clearsAt) }),
            NOW,
          ),
        ).toThrow(StatusMessageClearsAtPassedError);
      },
    );

    it('never touches the account version: the fact carries the message generation only', () => {
      const change: StatusMessageChange = blank().set(IN_REVIEW, NOW);

      expect(Object.keys(change.changed ?? {})).toEqual(['userId', 'generation', 'statusMessage']);
    });
  });

  describe('clear', () => {
    it('clears the current message with the next generation and a null fact', () => {
      const change: StatusMessageChange = stored(IN_REVIEW, 2).clear(NOW);

      expect(change.statusMessage.stored).toBeNull();
      expect(change.statusMessage.generation).toBe(3);
      expect(change.changed).toEqual({ userId: CAMILLE_ID, generation: 3, statusMessage: null });
    });

    it('changes nothing without a stored message', () => {
      const account: AccountStatusMessage = blank();

      expect(account.clear(NOW)).toEqual({ statusMessage: account, changed: null });
    });

    it('changes nothing once the stored message expired', () => {
      const account: AccountStatusMessage = stored(IN_REVIEW, 2);

      expect(account.clear(new Date('2026-11-24T10:00:00Z'))).toEqual({
        statusMessage: account,
        changed: null,
      });
    });
  });
});
