import { GetRecentAuthenticationInternalParams } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Class GetRecentAuthenticationPath
 *
 * @description
 * The session in `GET /internal/v1/sessions/{sessionId}/recent-authentication`.
 */
export class GetRecentAuthenticationPath extends zodDto(GetRecentAuthenticationInternalParams) {}
