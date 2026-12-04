import type { RecentAuthentication } from '../../../../models/sessions/recent-authentication.model.js';

/** Reads the current authentication window of a session in the account transaction. */
export interface ReadRecentSessionAuthentication {
  // #region Methods
  /** Reads the window only when the session belongs to the supplied actor. */
  execute(input: {
    readonly userId: string;
    readonly sessionId: string;
  }): Promise<
    | ({ readonly status: 'recent' } & RecentAuthentication)
    | { readonly status: 'stale' | 'not-found' }
  >;
  // #endregion
}
