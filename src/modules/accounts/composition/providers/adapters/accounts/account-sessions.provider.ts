import type { FactoryProvider } from '@nestjs/common';

import { AuthenticateSession } from '../../../../../sessions/public/session/authenticate-session.js';
import type { AuthenticateSessionOutput } from '../../../../../sessions/public/session/authenticate-session.js';
import { CheckSessionAuthentication } from '../../../../../sessions/public/session/check-session-authentication.js';
import type { CheckSessionAuthenticationOutput } from '../../../../../sessions/public/session/check-session-authentication.js';
import { AdvanceRevocationGeneration } from '../../../../../sessions/public/session/advance-revocation-generation.js';
import { DescribeOpenSession } from '../../../../../sessions/public/session/describe-open-session.js';
import type { DescribeOpenSessionOutput } from '../../../../../sessions/public/session/describe-open-session.js';
import { LockRevocationGeneration } from '../../../../../sessions/public/session/lock-revocation-generation.js';
import { CountOpenSessions } from '../../../../../sessions/public/session/count-open-sessions.js';
import type { CountOpenSessionsOutput } from '../../../../../sessions/public/session/count-open-sessions.js';
import { EndRecentAuthentication } from '../../../../../sessions/public/session/end-recent-authentication.js';
import { EraseUserSessions } from '../../../../../sessions/public/session/erase-user-sessions.js';
import { RevokeUserSessions } from '../../../../../sessions/public/session/revoke-user-sessions.js';
import type { RevokeUserSessionsOutput } from '../../../../../sessions/public/session/revoke-user-sessions.js';
import type { IssuingSession } from '../../../../application/models/sessions/issuing-session.model.js';
import type { RecentAuthentication } from '../../../../application/models/sessions/recent-authentication.model.js';
import type { SessionAuthentication } from '../../../../application/models/sessions/session-authentication.model.js';
import type { AccountSessions } from '../../../../application/ports/outbound/identity/sessions/account-sessions.port.js';
import { ACCOUNT_SESSIONS } from '../../../tokens/accounts/account-sessions.token.js';

/**
 * Constant accountSessionsProvider
 *
 * @description
 * Binds the `AccountSessions` port of the accounts module to the operations the sessions module
 * exports for it. Each of them runs in the system runner of the kit and joins the transaction of
 * the use case that calls it.
 *
 * @type {FactoryProvider<AccountSessions>}
 */
export const accountSessionsProvider: FactoryProvider<AccountSessions> = {
  provide: ACCOUNT_SESSIONS,
  inject: [
    CheckSessionAuthentication,
    AuthenticateSession,
    EndRecentAuthentication,
    RevokeUserSessions,
    CountOpenSessions,
    EraseUserSessions,
    LockRevocationGeneration,
    AdvanceRevocationGeneration,
    DescribeOpenSession,
  ],
  useFactory: (
    checkSessionAuthentication: CheckSessionAuthentication,
    authenticateSession: AuthenticateSession,
    endRecentAuthentication: EndRecentAuthentication,
    revokeUserSessions: RevokeUserSessions,
    countOpenSessions: CountOpenSessions,
    eraseUserSessions: EraseUserSessions,
    lockRevocationGeneration: LockRevocationGeneration,
    advanceRevocationGeneration: AdvanceRevocationGeneration,
    describeOpenSession: DescribeOpenSession,
  ): AccountSessions => ({
    check: async (
      userId: string,
      sessionId: string,
      lock?: boolean,
    ): Promise<SessionAuthentication> => {
      const checked: CheckSessionAuthenticationOutput = await checkSessionAuthentication.execute({
        userId,
        sessionId,
        ...(lock === true ? { lock } : {}),
      });
      return checked.status;
    },
    originatingSamlLink: async (userId: string, sessionId: string): Promise<string | null> => {
      const checked: CheckSessionAuthenticationOutput = await checkSessionAuthentication.execute({
        userId,
        sessionId,
      });
      return checked.samlLinkId;
    },
    authenticate: async (
      userId: string,
      sessionId: string,
      method: 'password' | 'email-code' | 'sso' | 'two-step',
    ): Promise<RecentAuthentication | null> => {
      // A confirmed email code, or an assertion of the company SSO without an authenticator code, is
      // a primary proof standing in for the password the account lacks: it opens a `password`
      // window, so two-step verification and its later activation treat it as they treat a
      // password (see the sessions MODULE.md).
      const recent: AuthenticateSessionOutput | null = await authenticateSession.execute({
        userId,
        sessionId,
        method: method === 'two-step' ? 'two-step' : 'password',
      });
      return recent === null
        ? null
        : { authenticatedAt: recent.authenticatedAt, expiresAt: recent.expiresAt };
    },
    endRecentAuthentication: (
      userId: string,
      exceptSessionId: string | null,
      scope: 'every-window' | 'password-windows',
    ): Promise<void> => endRecentAuthentication.execute({ userId, exceptSessionId, scope }),
    revokeAll: async (userId: string, exceptSessionId: string | null): Promise<number> => {
      const revoked: RevokeUserSessionsOutput = await revokeUserSessions.execute({
        userId,
        exceptSessionId,
      });
      return revoked.revokedCount;
    },
    countOpen: async (userId: string): Promise<number> => {
      const counted: CountOpenSessionsOutput = await countOpenSessions.execute({ userId });
      return counted.count;
    },
    erase: (userId: string): Promise<void> => eraseUserSessions.execute({ userId }),
    lockRevocationGeneration: async (userId: string): Promise<number> =>
      (await lockRevocationGeneration.execute({ userId })).generation,
    advanceRevocationGeneration: async (userId: string): Promise<void> => {
      await advanceRevocationGeneration.execute({ userId });
    },
    describe: async (
      userId: string,
      sessionId: string,
      lock: boolean,
    ): Promise<IssuingSession | null> => {
      const described: DescribeOpenSessionOutput | null = await describeOpenSession.execute({
        userId,
        sessionId,
        lock,
      });
      return described;
    },
  }),
};
