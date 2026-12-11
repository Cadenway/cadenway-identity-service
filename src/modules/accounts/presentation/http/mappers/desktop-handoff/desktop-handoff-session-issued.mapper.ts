import type { DesktopHandoffSessionIssued } from '@cadenway/contracts/types/internal/identity-service';

import type { RedeemDesktopHandoffOutput } from '../../../../application/use-cases/commands/desktop-handoff/redeem-desktop-handoff/redeem-desktop-handoff.output.js';
import { toUser } from '../accounts/user.mapper.js';

/**
 * Function toDesktopHandoffSessionIssued
 *
 * @description
 * The body of a redemption: the token once, the session, always persistent, and the account.
 *
 * @param {RedeemDesktopHandoffOutput} view - The desktop session and the account.
 * @returns {DesktopHandoffSessionIssued} The body.
 */
export function toDesktopHandoffSessionIssued(
  view: RedeemDesktopHandoffOutput,
): DesktopHandoffSessionIssued {
  return {
    token: view.session.token,
    session: {
      id: view.session.id,
      expiresAt: view.session.expiresAt.toISOString(),
      persistent: true,
    },
    user: toUser(view.user),
  };
}
