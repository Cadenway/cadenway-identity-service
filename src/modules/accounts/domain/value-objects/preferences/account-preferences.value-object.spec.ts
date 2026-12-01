import { describe, expect, it } from 'vitest';

import { InvalidPreferenceError } from '../../errors/preferences/invalid-preference.error.js';
import type { AccountPreferencesSnapshot } from './account-preferences-snapshot.value-object.js';
import { AccountPreferences } from './account-preferences.value-object.js';
import { DATE_FORMATS } from './date-format.value-object.js';
import { LIST_DENSITIES } from './list-density.value-object.js';
import { WEEK_STARTS } from './week-start.value-object.js';

/** Camille Martin's choices on Compte › Préférences, each away from its default. */
const CAMILLE: AccountPreferencesSnapshot = {
  dateFormat: 'iso',
  weekStart: 'sunday',
  listDensity: 'compact',
  reducedMotion: true,
  singleKeyShortcuts: false,
};

describe('AccountPreferences', () => {
  it('defaults to the values the contract gives an account that never set them', () => {
    expect(AccountPreferences.DEFAULT.snapshot).toEqual({
      dateFormat: 'numeric',
      weekStart: 'monday',
      listDensity: 'standard',
      reducedMotion: false,
      singleKeyShortcuts: true,
    });
  });

  it('lists the choices of the mockup in its order', () => {
    expect(DATE_FORMATS).toEqual(['numeric', 'abbreviated', 'iso']);
    expect(WEEK_STARTS).toEqual(['monday', 'sunday', 'saturday']);
    expect(LIST_DENSITIES).toEqual(['compact', 'standard', 'comfortable']);
  });

  it('keeps every choice of the contract', () => {
    for (const dateFormat of DATE_FORMATS) {
      expect(AccountPreferences.DEFAULT.with({ dateFormat }).dateFormat).toBe(dateFormat);
    }
    for (const weekStart of WEEK_STARTS) {
      expect(AccountPreferences.DEFAULT.with({ weekStart }).weekStart).toBe(weekStart);
    }
    for (const listDensity of LIST_DENSITIES) {
      expect(AccountPreferences.DEFAULT.with({ listDensity }).listDensity).toBe(listDensity);
    }
  });

  it.each([
    ['dateFormat', { dateFormat: 'long' }],
    ['weekStart', { weekStart: 'friday' }],
    ['listDensity', { listDensity: 'dense' }],
    ['reducedMotion', { reducedMotion: 'yes' }],
    ['singleKeyShortcuts', { singleKeyShortcuts: 1 }],
  ])('refuses a %s outside its choices with a typed error', (member, change) => {
    const values = { ...CAMILLE, ...change } as unknown as AccountPreferencesSnapshot;

    expect(() => AccountPreferences.of(values)).toThrow(InvalidPreferenceError);
    expect(() => AccountPreferences.of(values)).toThrow(`The ${member} preference`);
  });

  it('saves each preference alone and keeps the others', () => {
    const camille: AccountPreferences = AccountPreferences.of(CAMILLE);

    expect(camille.with({ weekStart: 'saturday' }).snapshot).toEqual({
      ...CAMILLE,
      weekStart: 'saturday',
    });
    expect(camille.with({ reducedMotion: false }).snapshot).toEqual({
      ...CAMILLE,
      reducedMotion: false,
    });
    expect(camille.with({}).snapshot).toEqual(CAMILLE);
  });

  it.each(['dateFormat', 'weekStart', 'listDensity', 'reducedMotion', 'singleKeyShortcuts'])(
    'refuses null for %s in a change instead of keeping the current value',
    (member) => {
      const change = { [member]: null } as unknown as Partial<AccountPreferencesSnapshot>;

      expect(() => AccountPreferences.of(CAMILLE).with(change)).toThrow(InvalidPreferenceError);
    },
  );

  it('keeps a preference a change gives as undefined', () => {
    expect(AccountPreferences.of(CAMILLE).with({ dateFormat: undefined }).snapshot).toEqual(
      CAMILLE,
    );
  });

  it('names the preferences that differ, in the order of the contract', () => {
    const camille: AccountPreferences = AccountPreferences.of(CAMILLE);

    expect(camille.differencesFrom(AccountPreferences.DEFAULT)).toEqual([
      'dateFormat',
      'weekStart',
      'listDensity',
      'reducedMotion',
      'singleKeyShortcuts',
    ]);
    expect(camille.differencesFrom(AccountPreferences.of(CAMILLE))).toEqual([]);
  });

  it('returns a copy of its values', () => {
    const snapshot = AccountPreferences.DEFAULT.snapshot as { dateFormat: string };
    snapshot.dateFormat = 'iso';

    expect(AccountPreferences.DEFAULT.dateFormat).toBe('numeric');
  });
});
