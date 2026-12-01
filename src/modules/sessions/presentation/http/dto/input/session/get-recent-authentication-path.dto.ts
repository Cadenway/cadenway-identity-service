import { GetRecentAuthenticationInternalParams } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class GetRecentAuthenticationPath
 *
 * @description
 * The path of `GET /internal/v1/sessions/{sessionId}/recent-authentication`, validated by the
 * generated validator of the contract.
 */
export class GetRecentAuthenticationPath extends zodDto(GetRecentAuthenticationInternalParams) {}
