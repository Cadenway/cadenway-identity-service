import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { RecentAuthentication } from '../../../../models/sessions/recent-authentication.model.js';
import type { ReadRecentSessionAuthentication } from '../../../../ports/outbound/identity/sessions/read-recent-session-authentication.port.js';
import type { AccountsUnitOfWork } from '../../../../ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import { reauthenticationRequired } from '../../../../services/two-step/recent-authentication.service.js';
import type { GetAccountRecentAuthenticationInput } from './get-account-recent-authentication.input.js';

/** Reads the session's window or resolves the account's required confirmation methods. */
export class GetAccountRecentAuthentication {
  // #region Constructor
  /** Takes the account transaction and the session reader that joins it. */
  public constructor(
    private readonly unitOfWork: AccountsUnitOfWork,
    private readonly recentAuthentication: ReadRecentSessionAuthentication,
  ) {}
  // #endregion

  // #region Methods
  /** Checks the verified actor's session before looking up the account's credentials. */
  public async execute(input: GetAccountRecentAuthenticationInput): Promise<RecentAuthentication> {
    return this.unitOfWork.run(
      async (store): Promise<RecentAuthentication> => {
        const read = await this.recentAuthentication.execute(input);
        switch (read.status) {
          case 'recent':
            return { authenticatedAt: read.authenticatedAt, expiresAt: read.expiresAt };
          case 'stale':
            throw new AccountRefusal(await reauthenticationRequired(store, input.userId));
          case 'not-found':
            throw new AccountRefusal({ reason: 'session-not-found' });
        }
      },
      { readOnly: true },
    );
  }
  // #endregion
}
