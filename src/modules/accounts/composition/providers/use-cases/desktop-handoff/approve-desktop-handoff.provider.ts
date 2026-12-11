import type { FactoryProvider } from '@nestjs/common';

import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../application/ports/outbound/identity/sessions/account-sessions.port.js';
import { Reauthenticate } from '../../../../application/use-cases/commands/authentication/reauthenticate/reauthenticate.use-case.js';
import { ReauthenticateWithEmailCode } from '../../../../application/use-cases/commands/authentication/reauthenticate-with-email-code/reauthenticate-with-email-code.use-case.js';
import { ApproveDesktopHandoff } from '../../../../application/use-cases/commands/desktop-handoff/approve-desktop-handoff/approve-desktop-handoff.use-case.js';
import { ACCOUNT_SESSIONS } from '../../../tokens/accounts/account-sessions.token.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';
import { DESKTOP_HANDOFF_EPOCH } from '../../../tokens/desktop-handoff/desktop-handoff-epoch.token.js';

/**
 * Constant approveDesktopHandoffProvider
 *
 * @description
 * Builds the approval of a desktop handoff on the confirmations of the re-authentication.
 *
 * @type {FactoryProvider<ApproveDesktopHandoff>}
 */
export const approveDesktopHandoffProvider: FactoryProvider<ApproveDesktopHandoff> = {
  provide: ApproveDesktopHandoff,
  inject: [
    Reauthenticate,
    ReauthenticateWithEmailCode,
    ACCOUNT_SESSIONS,
    CLOCK,
    DESKTOP_HANDOFF_EPOCH,
  ],
  useFactory: (
    reauthenticate: Reauthenticate,
    withEmailCode: ReauthenticateWithEmailCode,
    sessions: AccountSessions,
    clock: Clock,
    epoch: number | null,
  ): ApproveDesktopHandoff =>
    new ApproveDesktopHandoff(reauthenticate, withEmailCode, sessions, clock, epoch),
};
