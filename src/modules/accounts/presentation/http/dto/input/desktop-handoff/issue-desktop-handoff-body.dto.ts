import { IssueDesktopHandoffInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class IssueDesktopHandoffBody
 *
 * @description
 * The body of `POST /internal/v1/sessions/{sessionId}/desktop-handoffs`: the challenge and the
 * approval the issue consumes.
 */
export class IssueDesktopHandoffBody extends zodDto(IssueDesktopHandoffInternalBody) {}
