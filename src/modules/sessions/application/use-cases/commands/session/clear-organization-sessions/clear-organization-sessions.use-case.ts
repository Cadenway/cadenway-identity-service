import type { SessionsStore } from '../../../../models/session/sessions-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../../ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import type { ClearOrganizationSessionsInput } from './clear-organization-sessions.input.js';

/**
 * Clears one batch of the sessions whose current organization is one whose deletion was
 * scheduled, the housekeeping identity-service owes `organization.deletion-scheduled.v1`
 * ("Session contexts (housekeeping)" of `openapi/internal/identity-service.yaml`): each session
 * open at the instant of the batch (neither revoked, expired nor idle beyond the inactivity of
 * the organization) leaves the organization with its next version and appends
 * `session.organization-changed.v1`, so that realtime-gateway evicts its sockets. A session that
 * already ended for inactivity is left as it is: leaving the organization would give it the longer
 * inactivity of a session without one and bring it back. Its last activity and expiry are never
 * touched. Each cleared session is recorded for the deletion (`session_deletion_clearances`) in
 * the transaction of its event, and a batch never takes a session already cleared for that
 * deletion: a retry leaves alone a session that chose the organization again since. The access was
 * already cut by organization-service's membership proof; nothing is ever restored, and the last
 * choice of each account stays as it is. Runs in one system transaction: the sessions belong to
 * accounts and only name the organization, and their events carry no organization. Idempotent: a
 * batch that finds no such session changes nothing. Resolves with the count cleared; the caller
 * repeats it until a batch clears fewer than `limit`.
 */
export class ClearOrganizationSessions {
  // #region Constructor
  /** Binds the system transaction and the clock. */
  public constructor(
    private readonly unitOfWork: SessionsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /** Clears at most `limit` sessions and returns how many it cleared. */
  public execute(input: ClearOrganizationSessionsInput): Promise<number> {
    const now: Date = this.clock.now();
    return this.unitOfWork.run(async (store: SessionsStore): Promise<number> => {
      const acting = await store.sessions.lockOpenActingOn(
        input.organizationId,
        input.deletionId,
        now,
        input.limit,
      );
      for (const session of acting) {
        const cleared = session.leaveOrganization();
        await store.sessions.chooseOrganization(cleared);
        await store.sessions.recordDeletionClearance(
          cleared,
          input.organizationId,
          input.deletionId,
        );
        await store.events.sessionOrganizationChanged(cleared);
      }
      return acting.length;
    });
  }
  // #endregion
}
