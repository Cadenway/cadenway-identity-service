import { ReauthenticateInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class ReauthenticateBody
 *
 * @description
 * The body of `POST /internal/v1/sessions/{sessionId}/reauthentication`: the password of an account
 * without two-step verification, an authenticator code, or the email challenge with any
 * required authenticator proof. A mixed password or an empty body answers `400 request.invalid`.
 */
export class ReauthenticateBody extends zodDto(
  ReauthenticateInternalBody.refine(
    ({ password, code, emailCode }): boolean =>
      password === undefined
        ? code !== undefined || emailCode !== undefined
        : code === undefined && emailCode === undefined,
    { error: 'Expected a password or confirmation codes' },
  ),
) {}
