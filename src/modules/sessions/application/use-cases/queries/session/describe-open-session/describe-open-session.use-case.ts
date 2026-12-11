import type { Session } from '../../../../../domain/aggregates/session/session.aggregate.js';
import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { DescribeOpenSessionInput } from './describe-open-session.input.js';
import type { DescribeOpenSessionOutput } from './describe-open-session.output.js';

/**
 * Class DescribeOpenSession
 *
 * @description
 * Reads an open session of a person for the desktop sign-in handoff, in the system transaction of
 * its caller, which it joins: the issuing session's current membership, where the desktop session
 * starts, and its SAML source membership and link, which the desktop session keeps and whose
 * membership the redemption verifies with organization-service. A session of another person, an
 * unknown or an ended one reads as `null`. With `lock`, the session row stays locked until the end of
 * the transaction, so its revocation either committed before or waits for the caller. The time the
 * activity is judged at is read once the row is read, after any wait for its lock, so a session that
 * ended during the wait reads as `null`.
 */
export class DescribeOpenSession {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The system transaction, joined to the one of the caller.
   *
   * @type {SessionsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: SessionsUnitOfWork;

  /**
   * Property clock
   *
   * @description
   * The time of the check.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transaction and the clock.
   *
   * @param {SessionsUnitOfWork} unitOfWork - The system transaction.
   * @param {Clock} clock - The time of the check.
   * @constructor
   */
  public constructor(unitOfWork: SessionsUnitOfWork, clock: Clock) {
    this.unitOfWork = unitOfWork;
    this.clock = clock;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Reads the session when it is an open session of the person.
   *
   * @param {DescribeOpenSessionInput} input - The person, the session and whether to lock it.
   * @returns {Promise<DescribeOpenSessionOutput | null>} What it holds, `null` when not open.
   */
  public async execute(input: DescribeOpenSessionInput): Promise<DescribeOpenSessionOutput | null> {
    return this.unitOfWork.run(
      async (store: SessionsStore): Promise<DescribeOpenSessionOutput | null> => {
        const session: Session | null =
          input.lock === true
            ? await store.sessions.findForUpdate(input.sessionId)
            : await store.sessions.findById(input.sessionId);
        if (session?.userId !== input.userId || !session.isActiveAt(this.clock.now())) {
          return null;
        }
        const state = session.snapshot;
        return {
          membership:
            state.organizationId === null || state.memberId === null
              ? null
              : { organizationId: state.organizationId, memberId: state.memberId },
          samlMembership: state.samlMembership ?? null,
          samlLinkId: state.samlLinkId ?? null,
        };
      },
    );
  }
  // #endregion
}
