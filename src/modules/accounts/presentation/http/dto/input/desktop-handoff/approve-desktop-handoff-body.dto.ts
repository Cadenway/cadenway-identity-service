import { ApproveDesktopHandoffInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ApproveDesktopHandoffBody
 *
 * @description
 * The body of `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals`: the challenge and
 * the proof, as for the re-authentication: a password, or codes. A password with a code, or no
 * proof at all, answers `400 request.invalid`.
 */
export class ApproveDesktopHandoffBody extends zodDto(
  ApproveDesktopHandoffInternalBody.refine(
    ({ password, code, emailCode }): boolean =>
      password === undefined
        ? code !== undefined || emailCode !== undefined
        : code === undefined && emailCode === undefined,
    { error: 'Expected a password or confirmation codes' },
  ),
) {}
