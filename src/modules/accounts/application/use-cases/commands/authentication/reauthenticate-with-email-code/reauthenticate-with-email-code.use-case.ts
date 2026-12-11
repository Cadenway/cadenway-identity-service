import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import type { OneTimeCode } from '../../../../../domain/aggregates/one-time-codes/one-time-code.aggregate.js';
import type { OneTimeCodeCheck } from '../../../../../domain/aggregates/one-time-codes/one-time-code-check.aggregate.js';
import type { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { ProofRecorder } from '../../../../models/authentication/proof-recorder.model.js';
import type { Recorded } from '../../../../models/authentication/recorded.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import type { RecentAuthentication } from '../../../../models/sessions/recent-authentication.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { OneTimeCodeSecrets } from '../../../../ports/outbound/security/authentication/one-time-code-secrets.port.js';
import type { AuthenticatorAppSecrets } from '../../../../ports/outbound/security/two-step/authenticator-app-secrets.port.js';
import type { Totp } from '../../../../ports/outbound/security/two-step/totp.port.js';
import type { AccountsUnitOfWork } from '../../../../ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import {
  lockoutRefusal,
  refuseWrongAnswer,
} from '../../../../services/two-step/challenge-answers.service.js';
import {
  confirmsWith,
  reauthenticationRequired,
} from '../../../../services/two-step/recent-authentication.service.js';
import type { ReauthenticateWithEmailCodeInput } from './reauthenticate-with-email-code.input.js';

/** Confirms a passwordless account in the session that requested its email code. */
export class ReauthenticateWithEmailCode {
  // #region Constructor
  /** Takes the transaction, code, session and authenticator ports. */
  public constructor(
    private readonly unitOfWork: AccountsUnitOfWork,
    private readonly secrets: OneTimeCodeSecrets,
    private readonly sessions: AccountSessions,
    private readonly appSecrets: AuthenticatorAppSecrets,
    private readonly totp: Totp,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Consumes the email code and records recent authentication only after all required factors pass. */
  public async execute(input: ReauthenticateWithEmailCodeInput): Promise<RecentAuthentication> {
    return this.confirm(input, {
      afterAccountLock: (): Promise<void> => Promise.resolve(),
      record: (
        _store: AccountsStore,
        userId: string,
        sessionId: string,
        method: 'password' | 'email-code' | 'two-step',
      ): Promise<RecentAuthentication | null> =>
        this.sessions.authenticate(userId, sessionId, method),
    });
  }

  /**
   * Checks the email code and any required authenticator code as `execute` does, with the same
   * answers, attempts and lockouts, and lets the recorder record the confirmed proof in the same
   * transaction: the desktop sign-in handoff records an approval instead of a window. The recorder
   * runs right after the lock on the account, before the lock on the session.
   */
  public async confirm<TResult>(
    input: ReauthenticateWithEmailCodeInput,
    recorder: ProofRecorder<TResult>,
  ): Promise<TResult> {
    const now: Date = this.clock.now();
    const result: Recorded<TResult> | Refusal = await this.unitOfWork.run(
      async (store: AccountsStore): Promise<Recorded<TResult> | Refusal> => {
        const user: User | null = await store.users.lock(input.actorUserId);
        if (user === null) {
          return { reason: 'session-not-found' };
        }
        await recorder.afterAccountLock(user.id);
        if ((await this.sessions.check(user.id, input.sessionId, true)) === 'not-found') {
          return { reason: 'session-not-found' };
        }
        const verification: TwoStepVerification | null = await store.twoStep.lock(user.id);
        if (
          user.deleteAt !== null ||
          !user.isVerified ||
          !(await confirmsWith(store, user.id, [
            'email-code',
            'email-code-and-authenticator-app',
          ])) ||
          (verification !== null && input.code === null) ||
          (verification === null && input.code !== null)
        ) {
          return reauthenticationRequired(store, user.id);
        }
        if (verification !== null) {
          const locked: Refusal | null = lockoutRefusal(verification, now);
          if (locked !== null) return locked;
        }
        const candidateHash: string = this.secrets.hash({
          userId: user.id,
          purpose: 'reauthentication',
          code: input.emailCode,
          sessionId: input.sessionId,
          email: user.email.value,
        });
        const current: OneTimeCode | null = await store.codes.findCurrent(
          user.id,
          'reauthentication',
        );
        if (current === null) {
          return (await store.codes.endedWithHash(user.id, 'reauthentication', candidateHash))
            ? { reason: 'code-expired' }
            : { reason: 'code-invalid' };
        }
        if (current.snapshot.sessionId !== input.sessionId) {
          return { reason: 'code-invalid' };
        }
        const check: OneTimeCodeCheck = current.check(candidateHash, now, input.sessionId);
        if (check.outcome === 'expired') return { reason: 'code-expired' };
        if (check.outcome === 'refused') {
          await store.codes.save(check.code);
          return (await store.codes.endedWithHash(user.id, 'reauthentication', candidateHash))
            ? { reason: 'code-expired' }
            : { reason: 'code-invalid' };
        }
        if (verification !== null && input.code !== null) {
          const timeStep: number | null = await this.totp.verify(
            this.appSecrets.open(user.id, verification.sealedSecret),
            input.code,
            now,
            verification.lastAcceptedTimeStep,
          );
          if (timeStep === null) {
            return refuseWrongAnswer(store, verification, now, 'two-step-code-invalid');
          }
          await store.twoStep.update(verification.recordRightAnswer(timeStep));
        }
        await store.codes.save(check.code);
        const recorded: TResult | null = await recorder.record(
          store,
          user.id,
          input.sessionId,
          verification === null ? 'email-code' : 'two-step',
        );
        if (recorded === null) throw new AccountRefusal({ reason: 'session-not-found' });
        return { recorded };
      },
    );
    if ('reason' in result) throw new AccountRefusal(result);
    return result.recorded;
  }
  // #endregion
}
