import { UnlinkSignInProviderInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * The body of `POST /internal/v1/users/{userId}/sign-in-providers/{provider}/unlink`: the session
 * of the public request and the browser of the removal.
 */
export class UnlinkSignInProviderBody extends zodDto(UnlinkSignInProviderInternalBody) {}
