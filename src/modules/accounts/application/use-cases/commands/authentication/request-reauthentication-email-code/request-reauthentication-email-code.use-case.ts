import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { OneTimeCode } from '../../../../../domain/aggregates/one-time-codes/one-time-code.aggregate.js';
import type { AcceptedCodeRequest } from '../../../../../domain/policies/one-time-codes/accepted-code-request.policy.js';
import type { CodeRequestThrottle } from '../../../../../domain/policies/one-time-codes/code-request-throttle.policy.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { OneTimeCodeSecrets } from '../../../../ports/outbound/security/authentication/one-time-code-secrets.port.js';
import type { AccountsUnitOfWork } from '../../../../ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import type { CodeSentView } from '../../../../projections/authentication/code-sent-view.projection.js';
import { acceptCodeRequest } from '../../../../services/authentication/one-time-codes.service.js';
import { reauthenticationRequired } from '../../../../services/two-step/recent-authentication.service.js';
import type { RequestReauthenticationEmailCodeInput } from './request-reauthentication-email-code.input.js';

/** Issues a session-bound confirmation code to a verified passwordless account. */
export class RequestReauthenticationEmailCode {
  // #region Constructor
  /** Takes the transaction, code, session and clock ports. */
  public constructor(
    private readonly unitOfWork: AccountsUnitOfWork,
    private readonly secrets: OneTimeCodeSecrets,
    private readonly sessions: AccountSessions,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Applies the shared address throttle and records the restricted email event atomically. */
  public async execute(input: RequestReauthenticationEmailCodeInput): Promise<CodeSentView> {
    const now: Date = this.clock.now();
    return this.unitOfWork.run(async (store: AccountsStore): Promise<CodeSentView> => {
      const observed: User | null = await store.users.findById(input.actorUserId);
      if (observed === null) {
        throw new AccountRefusal({ reason: 'session-not-found' });
      }
      // Sign-up and sign-in code issuance lock this throttle before writing any account data.
      const throttle: CodeRequestThrottle = await store.codeRequests.lock(observed.email);
      const user: User | null = await store.users.lock(input.actorUserId);
      if (
        user === null ||
        (await this.sessions.check(user.id, input.sessionId, true)) === 'not-found'
      ) {
        throw new AccountRefusal({ reason: 'session-not-found' });
      }
      if (
        !user.email.equals(observed.email) ||
        user.deleteAt !== null ||
        !user.isVerified ||
        (await store.credentials.findHash(user.id)) !== null ||
        !(await store.hasLinkedSocialProvider(user.id))
      ) {
        throw new AccountRefusal(await reauthenticationRequired(store, user.id));
      }
      const accepted: AcceptedCodeRequest | Refusal = acceptCodeRequest(throttle, now);
      if ('reason' in accepted) {
        throw new AccountRefusal(accepted);
      }
      await store.codeRequests.save(user.email, accepted.throttle);
      await store.codes.replaceCurrent(user.id, 'reauthentication', now);
      const code: string = this.secrets.generate();
      const stored: OneTimeCode = await store.codes.insert(
        OneTimeCode.issue(
          user.id,
          'reauthentication',
          this.secrets.hash({
            userId: user.id,
            purpose: 'reauthentication',
            code,
            sessionId: input.sessionId,
            email: user.email.value,
          }),
          now,
          input.sessionId,
        ),
      );
      await store.events.reauthenticationCodeIssued({
        codeId: stored.id,
        user,
        purpose: 'reauthentication',
        code,
        expiresAt: stored.snapshot.expiresAt,
        recipient: user.email,
        requestedByUser: true,
      });
      return {
        email: user.email.value,
        expiresAt: stored.snapshot.expiresAt,
        resendAvailableAt: accepted.resendAvailableAt,
      };
    });
  }
  // #endregion
}
