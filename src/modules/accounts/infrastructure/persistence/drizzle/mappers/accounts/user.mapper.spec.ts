import { describe, expect, it } from 'vitest';

import { InvalidPreferenceError } from '../../../../../domain/errors/preferences/invalid-preference.error.js';
import { toAccountPreferences } from './user.mapper.js';

/** The preference columns of Camille Martin's row, as migration 0013 defaults them. */
const DEFAULTS = {
  dateFormat: 'numeric',
  weekStart: 'monday',
  listDensity: 'standard',
  reducedMotion: false,
  singleKeyShortcuts: true,
};

describe('toAccountPreferences', () => {
  it('reads the default columns as the default preferences', () => {
    expect(toAccountPreferences(DEFAULTS).snapshot).toEqual(DEFAULTS);
  });

  it('reads the stored choices', () => {
    const stored = {
      dateFormat: 'abbreviated',
      weekStart: 'saturday',
      listDensity: 'compact',
      reducedMotion: true,
      singleKeyShortcuts: false,
    };

    expect(toAccountPreferences(stored).snapshot).toEqual(stored);
  });

  it('refuses a stored value the checks of the table would refuse', () => {
    expect(() => toAccountPreferences({ ...DEFAULTS, listDensity: 'dense' })).toThrow(
      InvalidPreferenceError,
    );
  });
});
