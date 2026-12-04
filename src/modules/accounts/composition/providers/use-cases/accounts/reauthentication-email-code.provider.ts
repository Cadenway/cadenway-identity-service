import type { FactoryProvider } from '@nestjs/common';

import type { Clock } from '../../../../application/ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../application/ports/outbound/identity/sessions/account-sessions.port.js';
import type { OneTimeCodeSecrets } from '../../../../application/ports/outbound/security/authentication/one-time-code-secrets.port.js';
import type { AuthenticatorAppSecrets } from '../../../../application/ports/outbound/security/two-step/authenticator-app-secrets.port.js';
import type { Totp } from '../../../../application/ports/outbound/security/two-step/totp.port.js';
import type { AccountsUnitOfWork } from '../../../../application/ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { ReauthenticateWithEmailCode } from '../../../../application/use-cases/commands/authentication/reauthenticate-with-email-code/reauthenticate-with-email-code.use-case.js';
import { RequestReauthenticationEmailCode } from '../../../../application/use-cases/commands/authentication/request-reauthentication-email-code/request-reauthentication-email-code.use-case.js';
import { ACCOUNT_SESSIONS } from '../../../tokens/accounts/account-sessions.token.js';
import { UNIT_OF_WORK } from '../../../tokens/accounts/accounts-unit-of-work.token.js';
import { CLOCK } from '../../../tokens/accounts/clock.token.js';
import { CODE_SECRETS } from '../../../tokens/accounts/one-time-code-secrets.token.js';
import { AUTHENTICATOR_APP_SECRETS } from '../../../tokens/two-step/authenticator-app-secrets.token.js';
import { TOTP } from '../../../tokens/two-step/totp.token.js';

/** Provides issuance of the email challenge for the current session. */
export const requestReauthenticationEmailCodeProvider: FactoryProvider<RequestReauthenticationEmailCode> =
  {
    provide: RequestReauthenticationEmailCode,
    inject: [UNIT_OF_WORK, CODE_SECRETS, ACCOUNT_SESSIONS, CLOCK],
    useFactory: (
      unitOfWork: AccountsUnitOfWork,
      secrets: OneTimeCodeSecrets,
      sessions: AccountSessions,
      clock: Clock,
    ): RequestReauthenticationEmailCode =>
      new RequestReauthenticationEmailCode(unitOfWork, secrets, sessions, clock),
  };

/** Provides verification of the email challenge and, when enrolled, the authenticator code. */
export const reauthenticateWithEmailCodeProvider: FactoryProvider<ReauthenticateWithEmailCode> = {
  provide: ReauthenticateWithEmailCode,
  inject: [UNIT_OF_WORK, CODE_SECRETS, ACCOUNT_SESSIONS, AUTHENTICATOR_APP_SECRETS, TOTP, CLOCK],
  useFactory: (
    unitOfWork: AccountsUnitOfWork,
    secrets: OneTimeCodeSecrets,
    sessions: AccountSessions,
    appSecrets: AuthenticatorAppSecrets,
    totp: Totp,
    clock: Clock,
  ): ReauthenticateWithEmailCode =>
    new ReauthenticateWithEmailCode(unitOfWork, secrets, sessions, appSecrets, totp, clock),
};
