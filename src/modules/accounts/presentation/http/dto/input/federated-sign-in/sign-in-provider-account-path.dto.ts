import { ListLinkedSignInProvidersInternalParams } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * The path of the sign-in provider routes of an account under
 * `/internal/v1/users/{userId}/sign-in-providers`: the account.
 */
export class SignInProviderAccountPath extends zodDto(ListLinkedSignInProvidersInternalParams) {}
