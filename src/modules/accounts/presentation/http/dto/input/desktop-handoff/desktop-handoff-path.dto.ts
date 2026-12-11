import { ApproveDesktopHandoffInternalParams } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class DesktopHandoffPath
 *
 * @description
 * The path of the session-bound handoff routes: the id of the session of the request.
 */
export class DesktopHandoffPath extends zodDto(ApproveDesktopHandoffInternalParams) {}
