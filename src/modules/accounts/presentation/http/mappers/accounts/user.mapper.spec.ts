import { GetUserResponse } from '@cadenway/contracts/validators/internal/identity-service';
import { describe, expect, it } from 'vitest';

import type { AccountView } from '../../../../application/projections/accounts/account-view.projection.js';
import { toUser } from './user.mapper.js';

/** Camille Martin of Atelier Nord, with her choices on Compte › Préférences. */
const CAMILLE: AccountView = {
  id: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30',
  name: 'Camille Martin',
  email: 'camille.martin@ateliernord.fr',
  language: 'fr',
  displayName: 'camille',
  jobTitle: 'Responsable produit',
  timeZone: 'Europe/Paris',
  dateFormat: 'abbreviated',
  weekStart: 'sunday',
  listDensity: 'comfortable',
  reducedMotion: true,
  singleKeyShortcuts: false,
  version: 3,
  passwordChangedAt: new Date('2026-08-12T09:30:00Z'),
};

describe('toUser', () => {
  it('always sends the five preferences, in a body the contract validates', () => {
    const user = toUser(CAMILLE);

    expect(GetUserResponse.parse(user)).toEqual(user);
    expect(user).toEqual({
      id: CAMILLE.id,
      name: 'Camille Martin',
      email: 'camille.martin@ateliernord.fr',
      language: 'fr',
      displayName: 'camille',
      jobTitle: 'Responsable produit',
      timeZone: 'Europe/Paris',
      dateFormat: 'abbreviated',
      weekStart: 'sunday',
      listDensity: 'comfortable',
      reducedMotion: true,
      singleKeyShortcuts: false,
      passwordChangedAt: '2026-08-12T09:30:00.000Z',
      version: 3,
    });
  });
});
