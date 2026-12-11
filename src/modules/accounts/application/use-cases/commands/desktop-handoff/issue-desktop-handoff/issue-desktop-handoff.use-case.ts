import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { Refusal } from '../../../../models/authentication/refusal.model.js';
import type { IssuedHandoffCode } from '../../../../models/desktop-handoff/issued-handoff-code.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { DesktopHandoffSecrets } from '../../../../ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';
import type { AccountsUnitOfWork } from '../../../../ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { reauthenticationRequired } from '../../../../services/two-step/recent-authentication.service.js';
import type { IssueDesktopHandoffInput } from './issue-desktop-handoff.input.js';
import type { IssueDesktopHandoffOutput } from './issue-desktop-handoff.output.js';

/**
 * Constant CODE_LIFETIME_MS
 *
 * @description
 * How long a code waits for its redemption: 120 seconds.
 *
 * @type {number}
 */
const CODE_LIFETIME_MS: number = 120_000;

/**
 * Class IssueDesktopHandoff
 *
 * @description
 * Issues a desktop sign-in handoff code (`POST /internal/v1/sessions/{sessionId}/desktop-handoffs`,
 * "Desktop sign-in handoff" of the internal contract). One transaction locks the account, its
 * session revocation generation, then the session (`session.not-found` when it is not an open
 * session of the person), and consumes the approval the request names: of this session, for this
 * exact challenge, unexpired, recorded under the current generation and epoch. Without one it
 * answers `auth.reauthentication-required` with the methods of the account and stores nothing.
 * Then it stores the SHA-256 of a new code of 256 random bits with the account, the session, the
 * challenge, the generation, the epoch and the expiry, 120 seconds later, and returns the code once.
 * The session is neither opened nor extended, and its window of recent authentication stays as it is.
 */
export class IssueDesktopHandoff {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transaction of the issue.
   *
   * @type {AccountsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: AccountsUnitOfWork;

  /**
   * Property sessions
   *
   * @description
   * The sessions and the revocation generation of the account.
   *
   * @type {AccountSessions}
   * @readonly
   */
  private readonly sessions: AccountSessions;

  /**
   * Property secrets
   *
   * @description
   * Draws and hashes the codes.
   *
   * @type {DesktopHandoffSecrets}
   * @readonly
   */
  private readonly secrets: DesktopHandoffSecrets;

  /**
   * Property clock
   *
   * @description
   * The time of the issue.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;

  /**
   * Property epoch
   *
   * @description
   * The handoff epoch, `null` while the handoff is off.
   *
   * @type {number | null}
   * @readonly
   */
  private readonly epoch: number | null;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transaction, the sessions, the secrets, the clock and the epoch.
   *
   * @param {AccountsUnitOfWork} unitOfWork - The transaction.
   * @param {AccountSessions} sessions - The sessions of the account.
   * @param {DesktopHandoffSecrets} secrets - The codes.
   * @param {Clock} clock - The time of the issue.
   * @param {number | null} epoch - The handoff epoch.
   * @constructor
   */
  public constructor(
    unitOfWork: AccountsUnitOfWork,
    sessions: AccountSessions,
    secrets: DesktopHandoffSecrets,
    clock: Clock,
    epoch: number | null,
  ) {
    this.unitOfWork = unitOfWork;
    this.sessions = sessions;
    this.secrets = secrets;
    this.clock = clock;
    this.epoch = epoch;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Consumes the approval and issues the code.
   *
   * @param {IssueDesktopHandoffInput} input - The person, the session, the challenge and the approval.
   * @returns {Promise<IssueDesktopHandoffOutput>} The code, once.
   * @throws {AccountRefusal} `session.not-found`, `auth.reauthentication-required` or
   * `desktop-handoff-disabled`.
   */
  public async execute(input: IssueDesktopHandoffInput): Promise<IssueDesktopHandoffOutput> {
    const epoch: number | null = this.epoch;
    if (epoch === null) {
      throw new AccountRefusal({ reason: 'desktop-handoff-disabled' });
    }
    const issued: IssuedHandoffCode = this.secrets.issue();
    const outcome: IssueDesktopHandoffOutput | Refusal = await this.unitOfWork.run(
      async (store: AccountsStore): Promise<IssueDesktopHandoffOutput | Refusal> => {
        const user: User | null = await store.users.lock(input.actorUserId);
        if (user === null) {
          return { reason: 'session-not-found' };
        }
        const generation: number = await this.sessions.lockRevocationGeneration(user.id);
        if ((await this.sessions.describe(user.id, input.sessionId, true)) === null) {
          return { reason: 'session-not-found' };
        }
        const now: Date = this.clock.now();
        const approved: boolean =
          input.approvalId !== null &&
          (await store.desktopHandoffs.takeApproval({
            id: input.approvalId,
            userId: user.id,
            sessionId: input.sessionId,
            codeChallenge: input.codeChallenge,
            revocationGeneration: generation,
            epoch,
            now,
          }));
        if (!approved) {
          return reauthenticationRequired(store, user.id);
        }
        const expiresAt: Date = new Date(now.getTime() + CODE_LIFETIME_MS);
        await store.desktopHandoffs.storeCode(
          {
            codeHash: issued.codeHash,
            userId: user.id,
            sessionId: input.sessionId,
            codeChallenge: input.codeChallenge,
            revocationGeneration: generation,
            epoch,
            expiresAt,
          },
          now,
        );
        return { code: issued.code, expiresAt };
      },
    );
    if ('reason' in outcome) {
      throw new AccountRefusal(outcome);
    }
    return outcome;
  }
  // #endregion
}
