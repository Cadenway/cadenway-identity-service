import type { OrganizationSessionDataUnitOfWork } from '../../../../ports/outbound/transactions/session/organization-session-data-unit-of-work.port.js';
import type { EraseOrganizationSessionDataInput } from './erase-organization-session-data.input.js';

/**
 * Erases one batch of the session data of an organization deleted for good
 * (`organization.deleted.v1`): the last choices of the accounts that name it, so that no new
 * session starts there, its authentication policy and its realtime tickets. The sessions
 * themselves belong to accounts: `ClearOrganizationSessions` already made them leave it. Runs in
 * the tenant transaction of the organization context of its caller. Idempotent; resolves with the
 * count deleted, and the caller repeats it until a batch deletes nothing.
 */
export class EraseOrganizationSessionData {
  // #region Constructor
  /** Binds the tenant transaction. */
  public constructor(private readonly unitOfWork: OrganizationSessionDataUnitOfWork) {}
  // #endregion

  // #region Methods
  /** Deletes one batch and returns how many rows it deleted. */
  public execute(input: EraseOrganizationSessionDataInput): Promise<number> {
    return this.unitOfWork.eraseBatch(input.organizationId, input.limit);
  }
  // #endregion
}
