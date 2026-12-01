import { LookupStatusMessagesInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { zodDto } from '@cadenway/nest-common';

/**
 * Body of `POST /internal/v1/status-messages/lookup`, `StatusMessageLookup` of the contract,
 * validated with its generated schema made strict for `additionalProperties: false`: `userIds`
 * required, 0 to 100 UUIDs, repetitions allowed, no other member. Any failure answers
 * `400 request.invalid` before the use case runs.
 */
export class LookupStatusMessagesBody extends zodDto(LookupStatusMessagesInternalBody.strict()) {}
