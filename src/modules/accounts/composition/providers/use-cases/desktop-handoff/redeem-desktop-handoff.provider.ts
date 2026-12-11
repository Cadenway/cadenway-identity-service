import type { FactoryProvider } from '@nestjs/common';

import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { FederatedMembershipAuthority } from '../../../../application/ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { AccountSessions } from '../../../../application/ports/outbound/identity/sessions/account-sessions.port.js';
import type { SessionOpener } from '../../../../application/ports/outbound/identity/sessions/session-opener.port.js';
import type { DesktopHandoffSecrets } from '../../../../application/ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';
import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { RedeemDesktopHandoff } from '../../../../application/use-cases/commands/desktop-handoff/redeem-desktop-handoff/redeem-desktop-handoff.use-case.js';
import { ACCOUNT_SESSIONS } from '../../../tokens/accounts/account-sessions.token.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';
import { SESSION_OPENER } from '../../../tokens/accounts/session-opener.token.js';
import { DESKTOP_HANDOFF_EPOCH } from '../../../tokens/desktop-handoff/desktop-handoff-epoch.token.js';
import { DESKTOP_HANDOFF_SECRETS } from '../../../tokens/desktop-handoff/desktop-handoff-secrets.token.js';
import { FEDERATED_MEMBERSHIP_AUTHORITY } from '../../../tokens/federated-sign-in/federated-membership-authority.token.js';

/**
 * Constant redeemDesktopHandoffProvider
 *
 * @description
 * Builds the redemption of a desktop handoff code; organization-service vouches for a SAML source
 * membership when it is configured.
 *
 * @type {FactoryProvider<RedeemDesktopHandoff>}
 */
export const redeemDesktopHandoffProvider: FactoryProvider<RedeemDesktopHandoff> = {
  provide: RedeemDesktopHandoff,
  inject: [
    UNIT_OF_WORK,
    ACCOUNT_SESSIONS,
    SESSION_OPENER,
    FEDERATED_MEMBERSHIP_AUTHORITY,
    DESKTOP_HANDOFF_SECRETS,
    CLOCK,
    DESKTOP_HANDOFF_EPOCH,
  ],
  useFactory: (
    unitOfWork: AccountsUnitOfWork,
    sessions: AccountSessions,
    opener: SessionOpener,
    memberships: FederatedMembershipAuthority | null,
    secrets: DesktopHandoffSecrets,
    clock: Clock,
    epoch: number | null,
  ): RedeemDesktopHandoff =>
    new RedeemDesktopHandoff(unitOfWork, sessions, opener, memberships, secrets, clock, epoch),
};
