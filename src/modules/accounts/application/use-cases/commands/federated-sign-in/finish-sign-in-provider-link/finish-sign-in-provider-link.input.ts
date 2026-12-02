import type { SessionClient } from '../../../../models/sessions/session-client.model.js';

/** The redemption of a link receipt by the account and session that started the flow. */
export interface FinishSignInProviderLinkInput {
  // #region Properties
  /** The actor, from the verified internal token. */
  readonly actorUserId: string;

  /** The account of the path. */
  readonly userId: string;

  /** The session of the public request, which must be the session that started the flow. */
  readonly sessionId: string;

  /** The one-use receipt of the provider callback. */
  readonly receipt: string;

  /** The browser of the link, shown in the security e-mail. */
  readonly client: SessionClient;
  // #endregion
}
