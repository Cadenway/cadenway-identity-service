import type { OrganizationSessions } from '../../../../ports/outbound/sessions/organization-deletion/organization-sessions.port.js';
import type { ClearDeletingOrganizationSessionsInput } from './clear-deleting-organization-sessions.input.js';

/** Sessions cleared per system transaction. */
const BATCH_SIZE: number = 100;

/**
 * Clears the session contexts that hold an organization whose deletion was scheduled, batch after
 * batch, each committed on its own with its `session.organization-changed.v1`, until a batch
 * clears fewer than its size: a retry resumes with the sessions left. Stops between batches once
 * `signal` aborts. Resolves with the count cleared.
 */
export class ClearDeletingOrganizationSessions {
  // #region Constructor
  /** Binds the sessions module. */
  public constructor(private readonly sessions: OrganizationSessions) {}
  // #endregion

  // #region Methods
  /** Clears every session acting on the organization. */
  public async execute(
    input: ClearDeletingOrganizationSessionsInput,
    signal: AbortSignal,
  ): Promise<number> {
    let total: number = 0;
    let count: number;
    do {
      signal.throwIfAborted();
      count = await this.sessions.clearBatch(input.organizationId, BATCH_SIZE);
      total += count;
    } while (count === BATCH_SIZE);
    return total;
  }
  // #endregion
}
