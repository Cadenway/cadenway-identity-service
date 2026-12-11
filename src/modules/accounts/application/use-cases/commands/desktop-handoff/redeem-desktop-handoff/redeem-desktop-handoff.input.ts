import type { SessionClient } from '../../../../models/sessions/session-client.model.js';

/**
 * Interface RedeemDesktopHandoffInput
 *
 * @description
 * The desktop application redeeming a handoff code for a session of its own
 * (`POST /internal/v1/auth/desktop-handoffs/redemption`).
 */
export interface RedeemDesktopHandoffInput {
  // #region Properties
  /** The handoff code; never logged. */
  readonly code: string;

  /** The verifier of the challenge of the code (RFC 7636); never logged. */
  readonly codeVerifier: string;

  /** The address and the `User-Agent` of the desktop window. */
  readonly client: SessionClient;
  // #endregion
}
