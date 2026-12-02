import { FinishSignInProviderLinkInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * The body of `POST /internal/v1/users/{userId}/sign-in-providers/linking/finish`: the session of
 * the public request, the receipt of the callback and the browser of the link.
 */
export class FinishSignInProviderLinkBody extends zodDto(FinishSignInProviderLinkInternalBody) {}
