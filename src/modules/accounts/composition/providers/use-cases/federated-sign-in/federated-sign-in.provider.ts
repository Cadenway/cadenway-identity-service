import { randomBytes } from 'node:crypto';

import { CONFIG, remainingBudgetMs } from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { OutboxRelay, OutboxWriter } from '@cadenway/nest-messaging/outbox';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import { FindAuthoritativeMembership } from '../../../../../memberships/public/membership/find-authoritative-membership.js';
import { LockActiveMembership } from '../../../../../memberships/public/membership/lock-active-membership.js';
import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { DeviceReader } from '../../../../application/ports/outbound/device/accounts/device-reader.port.js';
import type { SocialFlowCredentials } from '../../../../application/ports/outbound/security/federation/social-flow-credentials.port.js';
import type { SocialProviderCatalog } from '../../../../application/ports/outbound/federation/social-sign-in/social-provider-catalog.port.js';
import type { AccountSessions } from '../../../../application/ports/outbound/identity/sessions/account-sessions.port.js';
import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import type { SignInProviderUnitOfWork } from '../../../../application/ports/outbound/transactions/federation/sign-in-provider-unit-of-work.port.js';
import { FinishSignInProviderLink } from '../../../../application/use-cases/commands/federated-sign-in/finish-sign-in-provider-link/finish-sign-in-provider-link.use-case.js';
import { StartSignInProviderLink } from '../../../../application/use-cases/commands/federated-sign-in/start-sign-in-provider-link/start-sign-in-provider-link.use-case.js';
import { UnlinkSignInProvider } from '../../../../application/use-cases/commands/federated-sign-in/unlink-sign-in-provider/unlink-sign-in-provider.use-case.js';
import { ListEnabledSignInProviders } from '../../../../application/use-cases/queries/federated-sign-in/list-enabled-sign-in-providers/list-enabled-sign-in-providers.use-case.js';
import { ListLinkedSignInProviders } from '../../../../application/use-cases/queries/federated-sign-in/list-linked-sign-in-providers/list-linked-sign-in-providers.use-case.js';
import type { FederatedMembershipAuthority } from '../../../../application/ports/outbound/identity/memberships/federated-membership-authority.port.js';
import { CompleteSamlSignIn } from '../../../../application/use-cases/commands/federated-sign-in/complete-saml-sign-in/complete-saml-sign-in.use-case.js';
import { CompleteSocialSignIn } from '../../../../application/use-cases/commands/federated-sign-in/complete-social-sign-in/complete-social-sign-in.use-case.js';
import { StartSamlSignIn } from '../../../../application/use-cases/commands/federated-sign-in/start-saml-sign-in/start-saml-sign-in.use-case.js';
import { StartSocialSignIn } from '../../../../application/use-cases/commands/federated-sign-in/start-social-sign-in/start-social-sign-in.use-case.js';
import { FinishSsoReauthentication } from '../../../../application/use-cases/commands/federated-sign-in/finish-sso-reauthentication/finish-sso-reauthentication.use-case.js';
import { StartSsoReauthentication } from '../../../../application/use-cases/commands/federated-sign-in/start-sso-reauthentication/start-sso-reauthentication.use-case.js';
import type { AuthenticatorAppSecrets } from '../../../../application/ports/outbound/security/two-step/authenticator-app-secrets.port.js';
import type { Totp } from '../../../../application/ports/outbound/security/two-step/totp.port.js';
import type { SsoReauthenticationUnitOfWork } from '../../../../application/ports/outbound/transactions/federation/sso-reauthentication-unit-of-work.port.js';
import type { DesktopApprovalFlowUnitOfWork } from '../../../../application/ports/outbound/transactions/federation/desktop-approval-flow-unit-of-work.port.js';
import { FinishDesktopHandoffSsoApproval } from '../../../../application/use-cases/commands/desktop-handoff/finish-desktop-handoff-sso-approval/finish-desktop-handoff-sso-approval.use-case.js';
import { StartDesktopHandoffSsoApproval } from '../../../../application/use-cases/commands/desktop-handoff/start-desktop-handoff-sso-approval/start-desktop-handoff-sso-approval.use-case.js';
import { SystemDesktopApprovalFlowUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/desktop-handoff/system-desktop-approval-flow.unit-of-work.js';
import { DESKTOP_HANDOFF_EPOCH } from '../../../tokens/desktop-handoff/desktop-handoff-epoch.token.js';
import { SystemSsoReauthenticationUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/federated-sign-in/system-sso-reauthentication.unit-of-work.js';
import { AUTHENTICATOR_APP_SECRETS } from '../../../tokens/two-step/authenticator-app-secrets.token.js';
import { TOTP } from '../../../tokens/two-step/totp.token.js';
import { isConfiguredSocialLink } from '../../../../application/services/federated-sign-in/configured-provider.service.js';
import type { FederatedConnection } from '../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { LinkedFederatedAccount } from '../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import { digestFederatedCredential } from '../../../../infrastructure/adapters/federated-sign-in/versioned-social-flow-credentials.adapter.js';
import { ConfiguredSamlSignInCatalog } from '../../../../infrastructure/adapters/saml/configured-saml-sign-in-catalog.adapter.js';
import { OutboxAccountEvents } from '../../../../infrastructure/messaging/outbox/accounts/outbox-account-events.adapter.js';
import { DrizzleSamlAssertionReplayGuard } from '../../../../infrastructure/persistence/drizzle/repositories/federated-sign-in/drizzle-saml-assertion-replay-guard.repository.js';
import { DrizzleSocialSignUpProvisioner } from '../../../../infrastructure/persistence/drizzle/repositories/federated-sign-in/drizzle-social-sign-up.repository.js';
import { SystemSignInProviderUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/federated-sign-in/system-sign-in-provider.unit-of-work.js';
import { SystemSocialFlowUnitOfWork } from '../../../../infrastructure/persistence/drizzle/transactions/federated-sign-in/system-social-flow.unit-of-work.js';
import { ACCOUNT_SESSIONS } from '../../../tokens/accounts/account-sessions.token.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';
import { DEVICE_READER } from '../../../tokens/accounts/device-reader.token.js';
import { FEDERATED_MEMBERSHIP_AUTHORITY } from '../../../tokens/federated-sign-in/federated-membership-authority.token.js';
import { FEDERATED_SIGN_IN_AUTHORITY } from '../../../tokens/federated-sign-in/federated-sign-in-authority.token.js';
import { createSocialSignInRuntime } from '../../adapters/federated-sign-in/social-sign-in-runtime.provider.js';

const federationRuntime = Symbol('FederationRuntime');
const federationWork = Symbol('FederationWork');
const signInProviderWork = Symbol('SignInProviderWork');
const ssoReauthenticationWork = Symbol('SsoReauthenticationWork');
// The company SSO flows that approve a desktop sign-in handoff, stored apart from the others.
const desktopApprovalSsoWork = Symbol('DesktopApprovalSsoWork');
const desktopApprovalFlowWork = Symbol('DesktopApprovalFlowWork');

/** The social authorities of a deployment without `SOCIAL_SIGN_IN_CONFIG`: none. */
const noSocialProviders: SocialProviderCatalog = { find: () => null };

interface FederationRuntime {
  // #region Properties
  /** OAuth authorities and versioned state credentials, when configured. */
  readonly social: ReturnType<typeof createSocialSignInRuntime>;

  /** Organization connections and asserted replay protection, when configured. */
  readonly saml: ConfiguredSamlSignInCatalog | null;
  // #endregion
}

interface FederationAuthority {
  // #region Properties
  /** Rechecks that the flow's exact configured connection can still authenticate. */
  readonly isAllowed: (userId: string, connection: FederatedConnection) => Promise<boolean>;

  /** Rechecks a locked social link against its configured issuer and, for Microsoft, application. */
  readonly isLinkConfigured: (link: LinkedFederatedAccount) => boolean;

  /** Locks and checks an active membership in the caller's transaction. */
  readonly activeMembershipId: (userId: string, organizationId: string) => Promise<string | null>;
  // #endregion
}

function randomCredential(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The flow credentials of a deployment without `SOCIAL_SIGN_IN_CONFIG`: a state can still be
 * digested and a receipt issued, but no flow starts and no provider secret is derived.
 */
const unconfiguredSocialCredentials: SocialFlowCredentials = {
  issue: () => {
    throw new Error('Social sign-in is not configured.');
  },
  receipt: randomCredential,
  digest: digestFederatedCredential,
  providerSecrets: () => {
    throw new Error('Social sign-in is not configured.');
  },
};

const samlCredentials = {
  issue: () => ({ state: randomCredential(), browserBinding: randomCredential() }),
  receipt: randomCredential,
  digest: digestFederatedCredential,
};

/** Binds the configured providers to the same eligibility policy at callback and receipt redemption. */
export const federatedSignInProviders: readonly FactoryProvider[] = [
  {
    provide: federationRuntime,
    inject: [CONFIG, SystemTransactionRunner],
    useFactory: (config: AppConfig, runner: SystemTransactionRunner): FederationRuntime => ({
      social: createSocialSignInRuntime(config),
      saml:
        config.SAML_SIGN_IN_CONNECTIONS === undefined
          ? null
          : new ConfiguredSamlSignInCatalog(
              config.SAML_SIGN_IN_CONNECTIONS,
              new DrizzleSamlAssertionReplayGuard(runner),
            ),
    }),
  },
  {
    provide: FEDERATED_MEMBERSHIP_AUTHORITY,
    inject: [FindAuthoritativeMembership],
    useFactory: (
      authority: FindAuthoritativeMembership | null,
    ): FederatedMembershipAuthority | null =>
      authority === null
        ? null
        : { find: (organizationId, userId) => authority.execute({ organizationId, userId }) },
  },
  {
    provide: FEDERATED_SIGN_IN_AUTHORITY,
    inject: [federationRuntime, LockActiveMembership],
    useFactory: (
      runtime: FederationRuntime,
      memberships: LockActiveMembership,
    ): FederationAuthority => ({
      isAllowed: (_userId, connection) =>
        Promise.resolve(
          connection.provider === 'saml'
            ? (runtime.saml?.findByConnection(connection) ?? null) !== null
            : runtime.social?.providers.find(connection.provider)?.connection.issuer ===
                connection.issuer,
        ),
      isLinkConfigured: ({ identity, clientId }) =>
        identity.provider === 'saml' ||
        isConfiguredSocialLink(runtime.social?.providers ?? noSocialProviders, {
          identity,
          clientId,
        }),
      activeMembershipId: async (userId, organizationId) =>
        (await memberships.execute({ organizationId, userId }))?.memberId ?? null,
    }),
  },
  {
    provide: federationWork,
    inject: [SystemTransactionRunner, FEDERATED_SIGN_IN_AUTHORITY, OutboxWriter, OutboxRelay],
    useFactory: (
      runner: SystemTransactionRunner,
      authority: FederationAuthority,
      outbox: OutboxWriter,
      relay: OutboxRelay,
    ) =>
      new SystemSocialFlowUnitOfWork(
        runner,
        async (_scope, userId, connection, expectedMemberId) => {
          if (!(await authority.isAllowed(userId, connection))) return false;
          return (
            connection.provider !== 'saml' ||
            (expectedMemberId !== undefined &&
              (await authority.activeMembershipId(userId, connection.organizationId)) ===
                expectedMemberId)
          );
        },
        // Each flow transaction waits no longer than the deadline the API gateway forwards.
        remainingBudgetMs,
        (scope, onAppend) =>
          new DrizzleSocialSignUpProvisioner(
            scope,
            new OutboxAccountEvents(scope, outbox, onAppend),
          ),
        () => {
          relay.wake();
        },
      ),
  },
  {
    provide: StartSocialSignIn,
    inject: [federationRuntime, CLOCK, federationWork],
    useFactory: ({ social }: FederationRuntime, clock: Clock, work: SystemSocialFlowUnitOfWork) =>
      social === null
        ? null
        : new StartSocialSignIn(social.providers, social.credentials, clock, work),
  },
  {
    provide: CompleteSocialSignIn,
    inject: [federationRuntime, CLOCK, federationWork],
    // Built even without SOCIAL_SIGN_IN_CONFIG: a link flow started before the configuration was
    // emptied still gets its receipt of intent `link`, recording an unavailable provider.
    useFactory: ({ social }: FederationRuntime, clock: Clock, work: SystemSocialFlowUnitOfWork) =>
      new CompleteSocialSignIn(
        social?.providers ?? noSocialProviders,
        social?.credentials ?? unconfiguredSocialCredentials,
        clock,
        work,
        // The deadline the API gateway forwards in `X-Request-Timeout-Ms` (nest-common middleware).
        { remainingMs: remainingBudgetMs },
      ),
  },
  {
    provide: StartSamlSignIn,
    inject: [federationRuntime, CLOCK, federationWork],
    useFactory: ({ saml }: FederationRuntime, clock: Clock, work: SystemSocialFlowUnitOfWork) =>
      saml === null ? null : new StartSamlSignIn(saml, samlCredentials, clock, work),
  },
  {
    provide: desktopApprovalFlowWork,
    inject: [SystemTransactionRunner],
    useFactory: (runner: SystemTransactionRunner): DesktopApprovalFlowUnitOfWork =>
      new SystemDesktopApprovalFlowUnitOfWork(runner),
  },
  {
    provide: CompleteSamlSignIn,
    inject: [
      federationRuntime,
      CLOCK,
      federationWork,
      FEDERATED_MEMBERSHIP_AUTHORITY,
      desktopApprovalFlowWork,
    ],
    useFactory: (
      { saml }: FederationRuntime,
      clock: Clock,
      work: SystemSocialFlowUnitOfWork,
      memberships: FederatedMembershipAuthority | null,
      approvalFlows: DesktopApprovalFlowUnitOfWork,
    ): CompleteSamlSignIn | null =>
      saml === null
        ? null
        : new CompleteSamlSignIn(saml, samlCredentials, clock, work, memberships, approvalFlows),
  },
  {
    provide: signInProviderWork,
    inject: [
      SystemTransactionRunner,
      UNIT_OF_WORK,
      OutboxWriter,
      OutboxRelay,
      FEDERATED_SIGN_IN_AUTHORITY,
    ],
    useFactory: (
      runner: SystemTransactionRunner,
      accounts: AccountsUnitOfWork,
      outbox: OutboxWriter,
      relay: OutboxRelay,
      authority: FederationAuthority,
    ): SignInProviderUnitOfWork =>
      new SystemSignInProviderUnitOfWork(runner, accounts, outbox, relay, authority),
  },
  {
    provide: ssoReauthenticationWork,
    inject: [SystemTransactionRunner, UNIT_OF_WORK, federationRuntime, FEDERATED_SIGN_IN_AUTHORITY],
    useFactory: (
      runner: SystemTransactionRunner,
      accounts: AccountsUnitOfWork,
      { saml }: FederationRuntime,
      authority: FederationAuthority,
    ): SsoReauthenticationUnitOfWork =>
      new SystemSsoReauthenticationUnitOfWork(runner, accounts, {
        activeMembershipId: authority.activeMembershipId,
        isConnectionConfigured: (connection) =>
          (saml?.findByConnection(connection) ?? null) !== null,
      }),
  },
  {
    provide: desktopApprovalSsoWork,
    inject: [SystemTransactionRunner, UNIT_OF_WORK, federationRuntime, FEDERATED_SIGN_IN_AUTHORITY],
    useFactory: (
      runner: SystemTransactionRunner,
      accounts: AccountsUnitOfWork,
      { saml }: FederationRuntime,
      authority: FederationAuthority,
    ): SsoReauthenticationUnitOfWork =>
      new SystemSsoReauthenticationUnitOfWork(
        runner,
        accounts,
        {
          activeMembershipId: authority.activeMembershipId,
          isConnectionConfigured: (connection) =>
            (saml?.findByConnection(connection) ?? null) !== null,
        },
        'desktop-handoff-approval',
      ),
  },
  {
    provide: StartDesktopHandoffSsoApproval,
    inject: [
      federationRuntime,
      desktopApprovalSsoWork,
      ACCOUNT_SESSIONS,
      FEDERATED_MEMBERSHIP_AUTHORITY,
      CLOCK,
      DESKTOP_HANDOFF_EPOCH,
    ],
    useFactory: (
      { saml }: FederationRuntime,
      work: SsoReauthenticationUnitOfWork,
      sessions: AccountSessions,
      memberships: FederatedMembershipAuthority | null,
      clock: Clock,
      epoch: number | null,
    ) =>
      new StartDesktopHandoffSsoApproval(
        new StartSsoReauthentication(work, sessions, saml, memberships, samlCredentials, clock),
        epoch,
      ),
  },
  {
    provide: FinishDesktopHandoffSsoApproval,
    inject: [
      desktopApprovalSsoWork,
      ACCOUNT_SESSIONS,
      FEDERATED_MEMBERSHIP_AUTHORITY,
      AUTHENTICATOR_APP_SECRETS,
      TOTP,
      CLOCK,
      DESKTOP_HANDOFF_EPOCH,
    ],
    useFactory: (
      work: SsoReauthenticationUnitOfWork,
      sessions: AccountSessions,
      memberships: FederatedMembershipAuthority | null,
      appSecrets: AuthenticatorAppSecrets,
      totp: Totp,
      clock: Clock,
      epoch: number | null,
    ) =>
      new FinishDesktopHandoffSsoApproval(
        new FinishSsoReauthentication(
          work,
          sessions,
          memberships,
          { digest: digestFederatedCredential },
          appSecrets,
          totp,
          clock,
        ),
        sessions,
        clock,
        epoch,
      ),
  },
  {
    provide: StartSsoReauthentication,
    inject: [
      federationRuntime,
      ssoReauthenticationWork,
      ACCOUNT_SESSIONS,
      FEDERATED_MEMBERSHIP_AUTHORITY,
      CLOCK,
    ],
    useFactory: (
      { saml }: FederationRuntime,
      work: SsoReauthenticationUnitOfWork,
      sessions: AccountSessions,
      memberships: FederatedMembershipAuthority | null,
      clock: Clock,
    ) => new StartSsoReauthentication(work, sessions, saml, memberships, samlCredentials, clock),
  },
  {
    provide: FinishSsoReauthentication,
    inject: [
      ssoReauthenticationWork,
      ACCOUNT_SESSIONS,
      FEDERATED_MEMBERSHIP_AUTHORITY,
      AUTHENTICATOR_APP_SECRETS,
      TOTP,
      CLOCK,
    ],
    useFactory: (
      work: SsoReauthenticationUnitOfWork,
      sessions: AccountSessions,
      memberships: FederatedMembershipAuthority | null,
      appSecrets: AuthenticatorAppSecrets,
      totp: Totp,
      clock: Clock,
    ) =>
      new FinishSsoReauthentication(
        work,
        sessions,
        memberships,
        { digest: digestFederatedCredential },
        appSecrets,
        totp,
        clock,
      ),
  },
  {
    provide: ListEnabledSignInProviders,
    inject: [federationRuntime],
    useFactory: ({ social }: FederationRuntime) =>
      new ListEnabledSignInProviders(social?.providers ?? noSocialProviders),
  },
  {
    provide: ListLinkedSignInProviders,
    inject: [federationRuntime, signInProviderWork],
    useFactory: ({ social }: FederationRuntime, work: SignInProviderUnitOfWork) =>
      new ListLinkedSignInProviders(work, social?.providers ?? noSocialProviders),
  },
  {
    provide: StartSignInProviderLink,
    inject: [federationRuntime, signInProviderWork, ACCOUNT_SESSIONS, CLOCK],
    useFactory: (
      { social }: FederationRuntime,
      work: SignInProviderUnitOfWork,
      sessions: AccountSessions,
      clock: Clock,
    ) =>
      new StartSignInProviderLink(
        work,
        sessions,
        social?.providers ?? noSocialProviders,
        social?.credentials ?? null,
        clock,
      ),
  },
  {
    provide: FinishSignInProviderLink,
    inject: [federationRuntime, signInProviderWork, ACCOUNT_SESSIONS, CLOCK, DEVICE_READER],
    useFactory: (
      { social }: FederationRuntime,
      work: SignInProviderUnitOfWork,
      sessions: AccountSessions,
      clock: Clock,
      devices: DeviceReader,
    ) =>
      new FinishSignInProviderLink(
        work,
        sessions,
        social?.providers ?? noSocialProviders,
        { digest: digestFederatedCredential },
        clock,
        devices,
      ),
  },
  {
    provide: UnlinkSignInProvider,
    inject: [
      federationRuntime,
      signInProviderWork,
      ACCOUNT_SESSIONS,
      FEDERATED_MEMBERSHIP_AUTHORITY,
      DEVICE_READER,
    ],
    useFactory: (
      { social, saml }: FederationRuntime,
      work: SignInProviderUnitOfWork,
      sessions: AccountSessions,
      memberships: FederatedMembershipAuthority | null,
      devices: DeviceReader,
    ) =>
      new UnlinkSignInProvider(
        work,
        sessions,
        social?.providers ?? noSocialProviders,
        saml,
        memberships,
        devices,
      ),
  },
];
