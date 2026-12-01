import type { StatusMessageLookupResult } from '@cadenway/contracts/types/internal/identity-service';
import { InternalAccess } from '@cadenway/nest-common';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';

import { LookupStatusMessages } from '../../../../application/use-cases/queries/status-message/lookup-status-messages/lookup-status-messages.use-case.js';
import { LookupStatusMessagesBody } from '../../dto/input/status-message/lookup-status-messages-body.dto.js';
import { toStatusMessageLookupResult } from '../../mappers/status-message/status-message-lookup.mapper.js';

/**
 * `POST /internal/v1/status-messages/lookup`, which the gateway calls for `GET /v1/members`,
 * `QUERY /v1/members` and `GET /v1/members/{memberId}` with the accounts of the members
 * organization-service answered. Issuer `api-gateway` only, actor `user` and an organization
 * (`403 auth.organization-required` without one); the kit's logger records that organization and
 * the user for tracing, and nothing checks either against the copy of the memberships: the gateway
 * is the authority on who may see these accounts. `AccountsModule` sets `Cache-Control: no-store`
 * on every response, refusals included. Emits no event.
 */
@Controller('internal/v1/status-messages/lookup')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'required' })
export class StatusMessageLookupController {
  // #region Constructor
  /** Binds the lookup, provided by `AccountsModule`. */
  public constructor(private readonly lookupStatusMessages: LookupStatusMessages) {}
  // #endregion

  // #region Methods
  /** Answers `200` with one item per known account, the current message or `null` and its version. */
  @Post()
  @HttpCode(200)
  public async lookup(@Body() body: LookupStatusMessagesBody): Promise<StatusMessageLookupResult> {
    return toStatusMessageLookupResult(
      await this.lookupStatusMessages.execute({ userIds: body.userIds }),
    );
  }
  // #endregion
}
