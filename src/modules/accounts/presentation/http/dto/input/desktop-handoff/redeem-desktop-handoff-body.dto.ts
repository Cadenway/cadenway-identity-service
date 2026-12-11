import { RedeemDesktopHandoffInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class RedeemDesktopHandoffBody
 *
 * @description
 * The body of `POST /internal/v1/auth/desktop-handoffs/redemption`: the code, the verifier and the
 * client of the desktop window. Neither the code nor the verifier is logged.
 */
export class RedeemDesktopHandoffBody extends zodDto(RedeemDesktopHandoffInternalBody) {}
