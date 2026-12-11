import type { FactoryProvider } from '@nestjs/common';

import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../application/ports/outbound/identity/sessions/account-sessions.port.js';
import type { DesktopHandoffSecrets } from '../../../../application/ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';
import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { IssueDesktopHandoff } from '../../../../application/use-cases/commands/desktop-handoff/issue-desktop-handoff/issue-desktop-handoff.use-case.js';
import { ACCOUNT_SESSIONS } from '../../../tokens/accounts/account-sessions.token.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';
import { DESKTOP_HANDOFF_EPOCH } from '../../../tokens/desktop-handoff/desktop-handoff-epoch.token.js';
import { DESKTOP_HANDOFF_SECRETS } from '../../../tokens/desktop-handoff/desktop-handoff-secrets.token.js';

/**
 * Constant issueDesktopHandoffProvider
 *
 * @description
 * Builds the issue of a desktop handoff code.
 *
 * @type {FactoryProvider<IssueDesktopHandoff>}
 */
export const issueDesktopHandoffProvider: FactoryProvider<IssueDesktopHandoff> = {
  provide: IssueDesktopHandoff,
  inject: [UNIT_OF_WORK, ACCOUNT_SESSIONS, DESKTOP_HANDOFF_SECRETS, CLOCK, DESKTOP_HANDOFF_EPOCH],
  useFactory: (
    unitOfWork: AccountsUnitOfWork,
    sessions: AccountSessions,
    secrets: DesktopHandoffSecrets,
    clock: Clock,
    epoch: number | null,
  ): IssueDesktopHandoff => new IssueDesktopHandoff(unitOfWork, sessions, secrets, clock, epoch),
};
