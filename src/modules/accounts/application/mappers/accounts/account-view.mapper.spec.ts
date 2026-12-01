import { describe, expect, it } from 'vitest';

import { User } from '../../../domain/aggregates/account/user.aggregate.js';
import { EmailAddress } from '../../../domain/value-objects/email/email-address.value-object.js';
import { AccountPreferences } from '../../../domain/value-objects/preferences/account-preferences.value-object.js';
import { toAccountView } from './account-view.mapper.js';

describe('toAccountView', () => {
  it('carries the five preferences of the account into its view', () => {
    const camille: User = User.restore({
      id: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30',
      email: EmailAddress.of('camille.martin@ateliernord.fr'),
      name: 'Camille Martin',
      language: 'fr',
      displayName: null,
      jobTitle: null,
      timeZone: 'Europe/Paris',
      preferences: AccountPreferences.DEFAULT.with({ dateFormat: 'iso', reducedMotion: true }),
      emailVerifiedAt: new Date('2026-11-08T12:00:00Z'),
      version: 4,
      signUpCount: 1,
      passwordChangedAt: new Date('2026-08-12T09:30:00Z'),
      deleteAt: null,
    });

    expect(toAccountView(camille)).toMatchObject({
      dateFormat: 'iso',
      weekStart: 'monday',
      listDensity: 'standard',
      reducedMotion: true,
      singleKeyShortcuts: true,
      version: 4,
    });
  });
});
