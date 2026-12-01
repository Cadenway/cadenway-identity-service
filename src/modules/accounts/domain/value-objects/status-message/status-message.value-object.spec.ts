import { describe, expect, it } from 'vitest';

import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import type { StatusMessageSnapshot } from './status-message-snapshot.value-object.js';
import { StatusMessage } from './status-message.value-object.js';

/** When Camille Martin, of Atelier Nord, saves her status before the Sprint 14 review. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

/** "En réunion" for 1 hour, as the example of the contract. */
const IN_A_MEETING: StatusMessageSnapshot = {
  icon: 'users',
  text: 'En réunion',
  clearAfter: '1-hour',
  clearsAt: new Date('2026-11-24T10:00:00Z'),
};

/** A message that never clears, with another text. */
function forever(text: string): StatusMessageSnapshot {
  return { icon: 'chat', text, clearAfter: 'never', clearsAt: null };
}

describe('StatusMessage', () => {
  it('trims the surrounding white space of the text before it is stored', () => {
    const message: StatusMessage = StatusMessage.of({ ...IN_A_MEETING, text: '  En réunion  ' });

    expect(message.snapshot).toEqual(IN_A_MEETING);
  });

  it('computes clearsAt from clearAfter at the save instant, in the time zone of the profile', () => {
    const saved: StatusMessage = StatusMessage.savedAt(
      { icon: 'house', text: ' Télétravail ', clearAfter: 'today' },
      NOW,
      'Europe/Paris',
    );

    expect(saved.snapshot).toEqual({
      icon: 'house',
      text: 'Télétravail',
      clearAfter: 'today',
      clearsAt: new Date('2026-11-24T23:00:00Z'),
    });
  });

  it('keeps a pictogram the contract may add later, as an opaque kebab-case name', () => {
    expect(StatusMessage.of({ ...forever('Congé'), icon: 'sun-horizon' }).icon).toBe('sun-horizon');
  });

  it.each(['', 'Users', 'fork_knife', 'fork-', 'a'.repeat(33)])(
    'refuses the pictogram %j',
    (icon: string) => {
      expect(() => StatusMessage.of({ ...forever('En réunion'), icon })).toThrow(
        InvalidStatusMessageError,
      );
    },
  );

  it('counts the text in UTF-16 code units: 80 accepted, 81 refused, an emoji taking two', () => {
    const eighty: string = 'a'.repeat(80);
    const fortyEmoji: string = '🙂'.repeat(40);

    expect(StatusMessage.of(forever(eighty)).text).toBe(eighty);
    expect(StatusMessage.of(forever(fortyEmoji)).text).toBe(fortyEmoji);
    expect(() => StatusMessage.of(forever(`${eighty}a`))).toThrow(InvalidStatusMessageError);
    expect(() => StatusMessage.of(forever(`${fortyEmoji}a`))).toThrow(InvalidStatusMessageError);
  });

  it.each([
    ['zero-width spaces', String.fromCharCode(0x200b, 0x200b, 0x200b)],
    ['zero-width joiners around a space', String.fromCharCode(0x200d, 0x20, 0x200c)],
    ['a word joiner', String.fromCharCode(0x2060)],
    ['a Hangul filler', String.fromCharCode(0x3164)],
    ['a blank Braille pattern', String.fromCharCode(0x2800, 0x2800)],
  ])('refuses a text of %s only, which has no visible character', (_case: string, text: string) => {
    expect(() => StatusMessage.of(forever(text))).toThrow(InvalidStatusMessageError);
  });

  it('accepts invisible characters beside a visible one', () => {
    const text: string = `${String.fromCharCode(0x200b)}En réunion${String.fromCharCode(0x2060)}`;

    expect(StatusMessage.of(forever(text)).text).toBe(text);
  });

  it('measures the limit after trimming', () => {
    expect(StatusMessage.of(forever(`  ${'a'.repeat(80)}  `)).text).toHaveLength(80);
  });

  it.each([
    ['blank', '   '],
    ['a line feed', 'En\nréunion'],
    ['a tab', 'En\tréunion'],
    ['DEL', `En${String.fromCharCode(0x7f)}réunion`],
    ['a C1 control', `En${String.fromCharCode(0x85)}réunion`],
    ['a line separator', `En${String.fromCharCode(0x2028)}réunion`],
    ['a bidirectional control', `En${String.fromCharCode(0x202e)}réunion`],
    ['an unpaired high surrogate', `En réunion${String.fromCharCode(0xd83d)}`],
    ['an unpaired low surrogate', `${String.fromCharCode(0xde42)}En réunion`],
  ])('refuses a text with %s', (_case: string, text: string) => {
    expect(() => StatusMessage.of(forever(text))).toThrow(InvalidStatusMessageError);
  });

  it('refuses an unknown clearAfter, an invalid instant and a clearsAt that does not match clearAfter', () => {
    expect(() => StatusMessage.of({ ...IN_A_MEETING, clearAfter: 'tomorrow' as 'today' })).toThrow(
      InvalidStatusMessageError,
    );
    expect(() => StatusMessage.of({ ...IN_A_MEETING, clearsAt: new Date(Number.NaN) })).toThrow(
      InvalidStatusMessageError,
    );
    expect(() =>
      StatusMessage.of({ ...IN_A_MEETING, clearsAt: new Date('+010000-01-01T00:00:00Z') }),
    ).toThrow(InvalidStatusMessageError);
    expect(() =>
      StatusMessage.of({ ...IN_A_MEETING, clearsAt: new Date('-000001-12-31T23:59:59Z') }),
    ).toThrow(InvalidStatusMessageError);
    expect(
      StatusMessage.of({ ...IN_A_MEETING, clearsAt: new Date('9999-12-31T23:59:59.999Z') })
        .clearsAt,
    ).toEqual(new Date('9999-12-31T23:59:59.999Z'));
    expect(() => StatusMessage.of({ ...IN_A_MEETING, clearsAt: null })).toThrow(
      InvalidStatusMessageError,
    );
    expect(() => StatusMessage.of({ ...forever('Disponible'), clearsAt: NOW })).toThrow(
      InvalidStatusMessageError,
    );
  });

  it('exists until its clearsAt instant, excluded, and forever without one', () => {
    const until: StatusMessage = StatusMessage.of(IN_A_MEETING);

    expect(until.existsAt(NOW)).toBe(true);
    expect(until.existsAt(new Date('2026-11-24T10:00:00Z'))).toBe(false);
    expect(StatusMessage.of(forever('Télétravail')).existsAt(new Date('2100-01-01'))).toBe(true);
  });

  it('compares the pictogram, the trimmed text, clearAfter and the clearsAt instant', () => {
    const message: StatusMessage = StatusMessage.of(IN_A_MEETING);

    expect(
      message.equals(
        StatusMessage.of({
          ...IN_A_MEETING,
          text: ' En réunion ',
          clearsAt: new Date(Date.parse('2026-11-24T10:00:00Z')),
        }),
      ),
    ).toBe(true);
    expect(message.equals(StatusMessage.of({ ...IN_A_MEETING, icon: 'chat' }))).toBe(false);
    expect(message.equals(StatusMessage.of({ ...IN_A_MEETING, text: 'En revue' }))).toBe(false);
    expect(message.equals(StatusMessage.of({ ...IN_A_MEETING, clearAfter: '4-hours' }))).toBe(
      false,
    );
    expect(
      message.equals(
        StatusMessage.of({ ...IN_A_MEETING, clearsAt: new Date('2026-11-24T10:00:00.001Z') }),
      ),
    ).toBe(false);
  });

  it('hands out copies of its instant', () => {
    const message: StatusMessage = StatusMessage.of(IN_A_MEETING);
    message.clearsAt?.setUTCFullYear(2000);
    message.snapshot.clearsAt?.setUTCFullYear(2000);

    expect(message.clearsAt).toEqual(new Date('2026-11-24T10:00:00Z'));
  });
});
