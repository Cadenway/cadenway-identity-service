import { describe, expect, it, vi } from 'vitest';

import {
  FakeAccountSessions,
  FakeDeviceReader,
  FixedClock,
  InMemoryAccounts,
} from '../../../../models/accounts/accounts.fixture.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import { InMemorySignInProviders } from '../../../../models/federated-sign-in/sign-in-providers.fixture.js';
import type { SamlMembership } from '../../../../models/sessions/saml-membership.model.js';
import type { SamlSignInCatalog } from '../../../../ports/outbound/federation/saml/saml-sign-in-catalog.port.js';
import type { SocialProviderCatalog } from '../../../../ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import { UnlinkSignInProvider } from './unlink-sign-in-provider.use-case.js';

const github = { provider: 'github', issuer: 'https://github.com' } as const;
const google = { provider: 'google', issuer: 'https://accounts.google.com' } as const;
const microsoft = {
  provider: 'microsoft',
  issuer: 'https://login.microsoftonline.com/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d/v2.0',
} as const;
/** The Microsoft application registration Atelier Nord configures now. */
const microsoftApp = 'atelier-nord-microsoft-app-2';
const atelierNordId = '01938f6e-6d1a-7c3e-9a51-2f0c4b8d7e10';
const saml = {
  provider: 'saml',
  issuer: 'https://sso.ateliernord.fr',
  organizationId: atelierNordId,
  connectionId: 'atelier-nord-saml',
} as const;

function fixture(options: { readonly password?: boolean; readonly samlConfigured?: boolean } = {}) {
  const clock = new FixedClock('2026-11-21T12:00:00Z');
  const accounts = new InMemoryAccounts();
  const camille = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hashed:x');
  if (options.password === false) accounts.state.credentials.delete(camille.id);
  const sessions = new FakeAccountSessions(clock);
  sessions.seed('session-recent', camille.id, clock.now());
  sessions.seed('session-stale', camille.id, null);
  const providers = new InMemorySignInProviders(accounts, () => clock.now());
  const configured = new Set<string>(['github']);
  const catalog: SocialProviderCatalog = {
    find: (name) =>
      configured.has(name)
        ? {
            connection: name === 'github' ? github : name === 'microsoft' ? microsoft : google,
            clientId: name === 'microsoft' ? microsoftApp : 'atelier-nord-app',
            authorizationUrl: () => new URL('https://provider.example/authorize'),
            verify: () => Promise.reject(new Error('Not called.')),
          }
        : null,
  };
  const samlCatalog = {
    findByVerifiedDomain: () => null,
    findByConnection: () => (options.samlConfigured === false ? null : { connection: saml }),
  } as unknown as SamlSignInCatalog;
  const membership = vi.fn((organizationId: string): Promise<SamlMembership | null> =>
    Promise.resolve({ organizationId, memberId: 'member' }),
  );
  const unlink = new UnlinkSignInProvider(
    providers,
    sessions,
    catalog,
    samlCatalog,
    { find: membership },
    new FakeDeviceReader(),
  );
  const input = {
    actorUserId: camille.id,
    userId: camille.id,
    sessionId: 'session-recent',
    provider: 'github',
    client: { ipAddress: '192.0.2.14', userAgent: null },
  } as const;
  return { unlink, input, camille, accounts, providers, configured, membership };
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  const error: unknown = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AccountRefusal);
  return (error as AccountRefusal).refusal;
}

function statuses(f: ReturnType<typeof fixture>): string[] {
  return f.providers.state.links.map(({ status }) => status);
}

describe('UnlinkSignInProvider', () => {
  it('revokes the link at the next version and emits its event when a password remains', async () => {
    const f = fixture();
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' }, '@cmartin');
    await f.unlink.execute(f.input);
    expect(statuses(f)).toEqual(['revoked']);
    expect(f.accounts.state.users.get(f.camille.id)?.version).toBe(f.camille.version + 1);
    expect(f.providers.state.events).toMatchObject([
      {
        name: 'user.sign-in-provider-unlinked.v1',
        change: { provider: 'github', accountLabel: '@cmartin' },
      },
    ]);
    expect(f.membership).not.toHaveBeenCalled();
  });

  it('checks the link before the recent authentication', async () => {
    const f = fixture();
    await expect(
      refusal(f.unlink.execute({ ...f.input, sessionId: 'session-stale' })),
    ).resolves.toEqual({ reason: 'sign-in-provider-not-found' });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    await expect(
      refusal(f.unlink.execute({ ...f.input, sessionId: 'session-stale' })),
    ).resolves.toEqual({ reason: 'reauthentication-required', methods: ['password'] });
    await expect(
      refusal(f.unlink.execute({ ...f.input, userId: 'another-account' })),
    ).resolves.toEqual({ reason: 'user-not-found' });
    expect(statuses(f)).toEqual(['active']);
  });

  it('refuses to remove the last sign-in method', async () => {
    const f = fixture({ password: false });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    await expect(refusal(f.unlink.execute(f.input))).resolves.toEqual({
      reason: 'last-sign-in-method',
      provider: 'github',
    });
    expect(statuses(f)).toEqual(['active']);
    expect(f.providers.state.events).toEqual([]);
  });

  it('counts another link only while its provider is configured', async () => {
    const f = fixture({ password: false });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedLink(f.camille.id, { ...google, subject: 'g-1' });
    await expect(refusal(f.unlink.execute(f.input))).resolves.toMatchObject({
      reason: 'last-sign-in-method',
    });
    f.configured.add('google');
    await f.unlink.execute(f.input);
    expect(statuses(f)).toEqual(['revoked', 'active']);
  });

  it('counts a Microsoft link only through the application registration it was made with', async () => {
    const f = fixture({ password: false });
    f.configured.add('microsoft');
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    // Made through the registration the tenant replaced: its subject no longer signs in.
    f.providers.seedLink(f.camille.id, { ...microsoft, subject: 'ms-old' }, null, 'old-app');
    await expect(refusal(f.unlink.execute(f.input))).resolves.toEqual({
      reason: 'last-sign-in-method',
      provider: 'github',
    });
    expect(statuses(f)).toEqual(['active', 'active']);

    const g = fixture({ password: false });
    g.configured.add('microsoft');
    g.providers.seedLink(g.camille.id, { ...github, subject: '482' });
    g.providers.seedLink(g.camille.id, { ...microsoft, subject: 'ms-1' }, null, microsoftApp);
    await g.unlink.execute(g.input);
    expect(statuses(g)).toEqual(['revoked', 'active']);
  });

  it('does not count a Microsoft link made before its application was recorded', async () => {
    const f = fixture({ password: false });
    f.configured.add('microsoft');
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedLink(f.camille.id, { ...microsoft, subject: 'ms-legacy' });
    await expect(refusal(f.unlink.execute(f.input))).resolves.toMatchObject({
      reason: 'last-sign-in-method',
    });
    await f.unlink.execute({ ...f.input, provider: 'microsoft' });
    expect(statuses(f)).toEqual(['active', 'revoked']);
  });

  it('never refuses the removal of a link whose provider is not configured', async () => {
    const f = fixture({ password: false });
    f.providers.seedLink(f.camille.id, { ...google, subject: 'g-1' });
    await f.unlink.execute({ ...f.input, provider: 'google' });
    expect(statuses(f)).toEqual(['revoked']);
  });

  it('counts a SAML link once organization-service confirms the membership live', async () => {
    const f = fixture({ password: false });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedSamlLink(f.camille.id, saml);
    f.providers.memberships.set(`${atelierNordId}/${f.camille.id}`, 'member');
    await f.unlink.execute(f.input);
    expect(f.membership).toHaveBeenCalledExactlyOnceWith(atelierNordId, f.camille.id);
    expect(statuses(f)).toEqual(['revoked']);
  });

  it.each([undefined, 'a-rejoined-membership'])(
    'refuses when the local membership no longer matches the confirmed one (%s)',
    async (localMemberId) => {
      const f = fixture({ password: false });
      f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
      f.providers.seedSamlLink(f.camille.id, saml);
      if (localMemberId !== undefined) {
        f.providers.memberships.set(`${atelierNordId}/${f.camille.id}`, localMemberId);
      }
      await expect(refusal(f.unlink.execute(f.input))).resolves.toEqual({
        reason: 'last-sign-in-method',
        provider: 'github',
      });
      expect(f.membership).toHaveBeenCalledOnce();
      expect(statuses(f)).toEqual(['active']);
    },
  );

  it('refuses when organization-service confirms the SAML membership ended', async () => {
    const f = fixture({ password: false });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedSamlLink(f.camille.id, saml);
    f.membership.mockResolvedValueOnce(null);
    await expect(refusal(f.unlink.execute(f.input))).resolves.toMatchObject({
      reason: 'last-sign-in-method',
    });
    expect(statuses(f)).toEqual(['active']);
  });

  it('fails closed and keeps the link when the membership cannot be verified', async () => {
    const f = fixture({ password: false });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedSamlLink(f.camille.id, saml);
    f.membership.mockRejectedValueOnce(new Error('organization-service unreachable'));
    await expect(f.unlink.execute(f.input)).rejects.toBeInstanceOf(MembershipUnverifiable);
    expect(statuses(f)).toEqual(['active']);
    expect(f.providers.state.events).toEqual([]);
  });

  it('does not count a SAML link whose connection is not configured', async () => {
    const f = fixture({ password: false, samlConfigured: false });
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedSamlLink(f.camille.id, saml);
    await expect(refusal(f.unlink.execute(f.input))).resolves.toMatchObject({
      reason: 'last-sign-in-method',
    });
    expect(f.membership).not.toHaveBeenCalled();
  });
  it('tries each SAML organization until one holds both live and locally', async () => {
    const f = fixture({ password: false });
    const otherOrganizationId = '01938f6e-0000-7000-8000-000000000002';
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedSamlLink(f.camille.id, saml);
    f.providers.seedSamlLink(f.camille.id, { ...saml, organizationId: otherOrganizationId });
    // Atelier Nord's local copy names another member; the other organization matches.
    f.providers.memberships.set(`${atelierNordId}/${f.camille.id}`, 'a-rejoined-membership');
    f.providers.memberships.set(`${otherOrganizationId}/${f.camille.id}`, 'other-member');
    f.membership.mockImplementation((organizationId) =>
      Promise.resolve({
        organizationId,
        memberId: organizationId === atelierNordId ? 'member' : 'other-member',
      }),
    );
    await f.unlink.execute(f.input);
    expect(f.membership.mock.calls.map(([organizationId]) => organizationId)).toEqual([
      atelierNordId,
      otherOrganizationId,
    ]);
    expect(statuses(f)).toEqual(['revoked']);
  });

  it('answers unavailable only when an unread organization prevents an answer', async () => {
    const f = fixture({ password: false });
    const otherOrganizationId = '01938f6e-0000-7000-8000-000000000002';
    f.providers.seedLink(f.camille.id, { ...github, subject: '482' });
    f.providers.seedSamlLink(f.camille.id, saml);
    f.providers.seedSamlLink(f.camille.id, { ...saml, organizationId: otherOrganizationId });
    f.providers.memberships.set(`${otherOrganizationId}/${f.camille.id}`, 'other-member');
    f.membership.mockImplementation((organizationId) =>
      organizationId === atelierNordId
        ? Promise.reject(new Error('organization-service unreachable'))
        : Promise.resolve({ organizationId, memberId: 'other-member' }),
    );
    await f.unlink.execute(f.input);
    expect(statuses(f)).toEqual(['revoked']);

    const g = fixture({ password: false });
    g.providers.seedLink(g.camille.id, { ...github, subject: '482' });
    g.providers.seedSamlLink(g.camille.id, saml);
    g.providers.seedSamlLink(g.camille.id, { ...saml, organizationId: otherOrganizationId });
    g.membership.mockImplementation((organizationId) =>
      organizationId === atelierNordId
        ? Promise.reject(new Error('organization-service unreachable'))
        : Promise.resolve(null),
    );
    await expect(g.unlink.execute(g.input)).rejects.toBeInstanceOf(MembershipUnverifiable);
    expect(statuses(g)).toEqual(['active']);
  });
});
