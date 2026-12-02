import { StartSignInProviderLinkInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * The body of `POST /internal/v1/users/{userId}/sign-in-providers/linking`: the session of the
 * public request and the provider.
 */
export class StartSignInProviderLinkBody extends zodDto(StartSignInProviderLinkInternalBody) {}
