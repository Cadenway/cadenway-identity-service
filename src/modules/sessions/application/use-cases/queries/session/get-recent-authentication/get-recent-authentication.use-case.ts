import type { Session } from '../../../../../domain/aggregates/session/session.aggregate.js';
import type { RecentAuthenticationWindow } from '../../../../../domain/value-objects/session/recent-authentication-window.value-object.js';
import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import { findOpenSessionOf } from '../../../../services/session/open-sessions.service.js';
import type { GetRecentAuthenticationInput } from './get-recent-authentication.input.js';
import type { GetRecentAuthenticationOutput } from './get-recent-authentication.output.js';

/**
 * Class GetRecentAuthentication
 *
 * @description
 * Reads the window of recent authentication of the session of a request, for the gateway before it
 * calls another service for a route that requires one (the request of a transfer of ownership,
 * `getRecentAuthenticationInternal` of `openapi/internal/identity-service.yaml`). It applies the
 * rule of the guarded routes of this service (`Session.recentAuthenticationAt`: 10 minutes, a
 * second factor only for an account with two-step verification) and writes nothing: reading the
 * window neither opens nor extends it, nor records an activity of the session. A session of
 * another person, an unknown and an ended one are all `not-found`. Runs in a system transaction:
 * a session belongs to no organization, and is read by its id and the verified actor.
 */
export class GetRecentAuthentication {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The system transaction of the read.
   *
   * @type {SessionsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: SessionsUnitOfWork;

  /**
   * Property clock
   *
   * @description
   * The time of the request.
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
   * Takes the ports of the read.
   *
   * @param {SessionsUnitOfWork} unitOfWork - The system transaction.
   * @param {Clock} clock - The time of the request.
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
   * Reads the window of the session.
   *
   * @param {GetRecentAuthenticationInput} input - The person and the session.
   * @returns {Promise<GetRecentAuthenticationOutput>} The window, `stale` or `not-found`.
   */
  public async execute(
    input: GetRecentAuthenticationInput,
  ): Promise<GetRecentAuthenticationOutput> {
    const now: Date = this.clock.now();
    return this.unitOfWork.run(
      async (store: SessionsStore): Promise<GetRecentAuthenticationOutput> => {
        const session: Session | null = await findOpenSessionOf(
          store,
          input.userId,
          input.sessionId,
          now,
          false,
        );
        if (session === null) {
          return { status: 'not-found' };
        }
        const twoStepVerificationEnabled: boolean = await store.enrollments.isEnrolled(
          input.userId,
        );
        const window: RecentAuthenticationWindow | null = session.recentAuthenticationAt(
          now,
          twoStepVerificationEnabled,
        );
        return window === null
          ? { status: 'stale', twoStepVerificationEnabled }
          : {
              status: 'recent',
              authenticatedAt: window.authenticatedAt,
              expiresAt: window.expiresAt,
            };
      },
    );
  }
  // #endregion
}
