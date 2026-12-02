import type { SessionClient } from '../../../../models/sessions/session-client.model.js';

/** The removal of the link of a social provider from the account of the actor. */
export interface UnlinkSignInProviderInput {
  // #region Properties
  /** The actor, from the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path. */
  readonly userId: string;

  /** The session of the public request, whose recent authentication is checked. */
  readonly sessionId: string;

  /** The provider of the link. */
  readonly provider: 'google' | 'github' | 'microsoft' | 'gitlab';

  /** The browser of the removal, shown in the security e-mail. */
  readonly client: SessionClient;
  // #endregion
}
