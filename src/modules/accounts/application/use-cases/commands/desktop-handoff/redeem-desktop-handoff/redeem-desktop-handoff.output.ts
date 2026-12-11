import type { OpenedSession } from '../../../../models/sessions/opened-session.model.js';
import type { AccountView } from '../../../../projections/accounts/account-view.projection.js';

/**
 * Interface RedeemDesktopHandoffOutput
 *
 * @description
 * The persistent session of the desktop window, its token returned once, and the account.
 */
export interface RedeemDesktopHandoffOutput {
  // #region Properties
  /** The session and its token. */
  readonly session: OpenedSession;

  /** The account. */
  readonly user: AccountView;
  // #endregion
}
