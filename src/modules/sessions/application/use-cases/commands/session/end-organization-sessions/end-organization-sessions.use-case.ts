import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { EndOrganizationSessionsInput } from './end-organization-sessions.input.js';

/**
 * Settles one batch of the sessions neither revoked nor expired that still name an organization
 * deleted for good, before its authentication policy is erased: a session already idle beyond
 * the inactivity of that policy is closed for good (`Session.closeForInactivity`, no event, as a
 * session closing for inactivity emits none), so that losing the policy can never make it active
 * again under the longer inactivity of a session without organization; a session still open
 * leaves the organization with `session.organization-changed.v1`. Runs in one system transaction:
 * the sessions belong to accounts and their events carry no organization. Idempotent: a batch that
 * finds no such session changes nothing. Resolves with the count settled; the caller repeats it
 * until a batch settles fewer than `limit`.
 */
export class EndOrganizationSessions {
  // #region Constructor
  /** Binds the system transaction and the clock. */
  public constructor(
    private readonly unitOfWork: SessionsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Settles at most `limit` sessions and returns how many it settled. */
  public execute(input: EndOrganizationSessionsInput): Promise<number> {
    const now: Date = this.clock.now();
    return this.unitOfWork.run(async (store: SessionsStore): Promise<number> => {
      const unended = await store.sessions.lockUnendedActingOn(
        input.organizationId,
        now,
        input.limit,
      );
      for (const session of unended) {
        if (session.isActiveAt(now)) {
          const cleared = session.leaveOrganization();
          await store.sessions.chooseOrganization(cleared);
          await store.events.sessionOrganizationChanged(cleared);
        } else {
          await store.sessions.revoke(session.closeForInactivity(now));
        }
      }
      return unended.length;
    });
  }
  // #endregion
}
