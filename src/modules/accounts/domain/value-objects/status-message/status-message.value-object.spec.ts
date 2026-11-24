import { describe, expect, it } from 'vitest';

import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import { StatusMessage } from './status-message.value-object.js';

/** When Camille Martin, of Atelier Nord, saves her status before the Sprint 14 review. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

describe('StatusMessage', () => {
  it('trims the surrounding white space of the text before it is stored', () => {
    const message: StatusMessage = StatusMessage.of({
      icon: 'users',
      text: '  En réunion  ',
      clearsAt: new Date('2026-11-24T10:00:00Z'),
    });

    expect(message.snapshot).toEqual({
      icon: 'users',
      text: 'En réunion',
      clearsAt: new Date('2026-11-24T10:00:00Z'),
    });
  });

  it('keeps a pictogram the contract may add later, as an opaque kebab-case name', () => {
    expect(StatusMessage.of({ icon: 'sun-horizon', text: 'Congé', clearsAt: null }).icon).toBe(
      'sun-horizon',
    );
  });

  it.each(['', 'Users', 'fork_knife', 'fork-', 'a'.repeat(33)])(
    'refuses the pictogram %j',
    (icon: string) => {
      expect(() => StatusMessage.of({ icon, text: 'En réunion', clearsAt: null })).toThrow(
        InvalidStatusMessageError,
      );
    },
  );

  it('accepts a text of 80 code points, emoji included, and refuses 81', () => {
    const eighty: string = '🙂'.repeat(80);

    expect(StatusMessage.of({ icon: 'chat', text: eighty, clearsAt: null }).text).toBe(eighty);
    expect(() => StatusMessage.of({ icon: 'chat', text: `${eighty}a`, clearsAt: null })).toThrow(
      InvalidStatusMessageError,
    );
  });

  it.each(['   ', 'En\nréunion', 'En\tréunion', 'En\u007Fréunion'])(
    'refuses a blank or multi-line text %j',
    (text: string) => {
      expect(() => StatusMessage.of({ icon: 'chat', text, clearsAt: null })).toThrow(
        InvalidStatusMessageError,
      );
    },
  );

  it('refuses an invalid instant', () => {
    expect(() =>
      StatusMessage.of({ icon: 'chat', text: 'En réunion', clearsAt: new Date(Number.NaN) }),
    ).toThrow(InvalidStatusMessageError);
  });

  it('exists until its clearsAt instant, excluded, and forever without one', () => {
    const until: StatusMessage = StatusMessage.of({
      icon: 'coffee',
      text: 'Pause',
      clearsAt: new Date('2026-11-24T09:30:00Z'),
    });

    expect(until.existsAt(NOW)).toBe(true);
    expect(until.existsAt(new Date('2026-11-24T09:30:00Z'))).toBe(false);
    expect(
      StatusMessage.of({ icon: 'house', text: 'Télétravail', clearsAt: null }).existsAt(NOW),
    ).toBe(true);
  });

  it('compares the pictogram, the trimmed text and the clearsAt instant', () => {
    const message: StatusMessage = StatusMessage.of({
      icon: 'users',
      text: 'En réunion',
      clearsAt: new Date('2026-11-24T10:00:00.000Z'),
    });

    expect(
      message.equals(
        StatusMessage.of({
          icon: 'users',
          text: ' En réunion ',
          clearsAt: new Date(Date.parse('2026-11-24T10:00:00Z')),
        }),
      ),
    ).toBe(true);
    expect(
      message.equals(StatusMessage.of({ icon: 'users', text: 'En réunion', clearsAt: null })),
    ).toBe(false);
    expect(
      message.equals(
        StatusMessage.of({
          icon: 'chat',
          text: 'En réunion',
          clearsAt: new Date('2026-11-24T10:00:00Z'),
        }),
      ),
    ).toBe(false);
  });

  it('hands out copies of its instant', () => {
    const message: StatusMessage = StatusMessage.of({
      icon: 'users',
      text: 'En réunion',
      clearsAt: new Date('2026-11-24T10:00:00Z'),
    });
    message.clearsAt?.setUTCFullYear(2000);

    expect(message.clearsAt).toEqual(new Date('2026-11-24T10:00:00Z'));
  });
});
