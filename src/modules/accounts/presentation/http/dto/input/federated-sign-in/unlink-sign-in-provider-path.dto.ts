import { UnlinkSignInProviderInternalParams } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * The path of `POST /internal/v1/users/{userId}/sign-in-providers/{provider}/unlink`: the account
 * and the provider.
 */
export class UnlinkSignInProviderPath extends zodDto(UnlinkSignInProviderInternalParams) {}
