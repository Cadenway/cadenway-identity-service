import { describe, expect, it } from 'vitest';

import { FixedClock, InMemoryAccounts } from '../../../../models/accounts/accounts.fixture.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import { InMemorySignInProviders } from '../../../../models/federated-sign-in/sign-in-providers.fixture.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import { ListEnabledSignInProviders } from '../list-enabled-sign-in-providers/list-enabled-sign-in-providers.use-case.js';
import { ListLinkedSignInProviders } from './list-linked-sign-in-providers.use-case.js';

const github = { provider: 'github', issuer: 'https://github.com' } as const;
const gitlab = { provider: 'gitlab', issuer: 'https://gitlab.com' } as const;
const google = { provider: 'google', issuer: 'https://accounts.google.com' } as const;
const microsoft = {
  provider: 'microsoft',
  issuer: 'https://login.microsoftonline.com/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/v2.0',
} as const;

function catalog(
  ...configured: readonly (typeof github | typeof gitlab | typeof google | typeof microsoft)[]
) {
  const providers: SocialProviderCatalog = {
    find: (name) => {
      const connection = configured.find(({ provider }) => provider === name);
      return connection === undefined
        ? null
        : {
            connection,
            clientId: 'atelier-nord-app',
            authorizationUrl: () => new URL('https://provider.example/authorize'),
            verify: () => Promise.reject(new Error('Not called.')),
          };
    },
  };
  return providers;
}

describe('ListLinkedSignInProviders', () => {
  it('lists the active links in screen order with their state and whether a password exists', async () => {
    const clock = new FixedClock('2026-11-21T12:00:00Z');
    const accounts = new InMemoryAccounts();
    const camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:x');
    const links = new InMemorySignInProviders(accounts, () => clock.now());
    links.seedLink(camille.id, { ...gitlab, subject: 'gl-1' }, '@cmartin');
    const revoked = links.seedLink(camille.id, { ...google, subject: 'g-0' });
    links.state.links[1] = { ...revoked, status: 'revoked' };
    links.seedLink(camille.id, { ...github, subject: '482' }, '@cmartin');
    const list = new ListLinkedSignInProviders(links, catalog(github));

    await expect(list.execute({ actorUserId: camille.id, userId: camille.id })).resolves.toEqual({
      items: [
        {
          provider: 'github',
          accountLabel: '@cmartin',
          enabled: true,
          linkedAt: clock.now(),
          lastUsedAt: null,
        },
        {
          provider: 'gitlab',
          accountLabel: '@cmartin',
          enabled: false,
          linkedAt: clock.now(),
          lastUsedAt: null,
        },
      ],
      hasPassword: true,
    });
    accounts.state.credentials.delete(camille.id);
    await expect(
      list.execute({ actorUserId: camille.id, userId: camille.id }),
    ).resolves.toMatchObject({ hasPassword: false });
  });

  it('enables a Microsoft link only through the application registration it was made with', async () => {
    const clock = new FixedClock('2026-11-21T12:00:00Z');
    const accounts = new InMemoryAccounts();
    const camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:x');
    const ines = accounts.seedUser('ines.roux@ateliernord.fr', true, 'hashed:y');
    const theo = accounts.seedUser('theo.bernard@ateliernord.fr', true, 'hashed:z');
    const links = new InMemorySignInProviders(accounts, () => clock.now());
    links.seedLink(camille.id, { ...microsoft, subject: 'ms-1' }, null, 'atelier-nord-app');
    links.seedLink(ines.id, { ...microsoft, subject: 'ms-2' }, null, 'replaced-app');
    links.seedLink(theo.id, { ...microsoft, subject: 'ms-3' });
    const list = new ListLinkedSignInProviders(links, catalog(microsoft));
    const enabled = async (userId: string): Promise<boolean | undefined> =>
      (await list.execute({ actorUserId: userId, userId })).items[0]?.enabled;

    await expect(enabled(camille.id)).resolves.toBe(true);
    await expect(enabled(ines.id)).resolves.toBe(false);
    // Made before the application was recorded: whether it still signs in cannot be told.
    await expect(enabled(theo.id)).resolves.toBe(false);
  });

  it('answers another account as not found', async () => {
    const accounts = new InMemoryAccounts();
    const camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:x');
    const list = new ListLinkedSignInProviders(
      new InMemorySignInProviders(accounts, () => new Date()),
      catalog(),
    );
    await expect(
      list.execute({ actorUserId: camille.id, userId: 'another-account' }),
    ).rejects.toBeInstanceOf(AccountRefusal);
  });
});

describe('ListEnabledSignInProviders', () => {
  it('lists the configured providers in the order Google, GitHub, Microsoft, GitLab', () => {
    expect(new ListEnabledSignInProviders(catalog(gitlab, github, google)).execute()).toEqual([
      'google',
      'github',
      'gitlab',
    ]);
    expect(new ListEnabledSignInProviders(catalog()).execute()).toEqual([]);
  });
});
