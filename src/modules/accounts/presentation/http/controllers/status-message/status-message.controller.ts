import type { CurrentStatusMessage } from '@cadenway/contracts/types/internal/identity-service';
import {
  ClearStatusMessageInternalHeader,
  GetStatusMessageInternalParams,
  SetStatusMessageInternalHeader,
} from '@cadenway/contracts/validators/internal/identity-service';
import {
  formatEtag,
  getOrganizationContext,
  InternalAccess,
  ProblemException,
  zodDto,
} from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { ClearStatusMessage } from '../../../../application/use-cases/commands/status-message/clear-status-message/clear-status-message.use-case.js';
import { SetStatusMessage } from '../../../../application/use-cases/commands/status-message/set-status-message/set-status-message.use-case.js';
import { GetStatusMessage } from '../../../../application/use-cases/queries/status-message/get-status-message/get-status-message.use-case.js';
import { SetStatusMessageBody } from '../../dto/input/status-message/set-status-message-body.dto.js';
import { answerRefusals } from '../../errors/authentication/account-refusal.problem.js';
import { toCurrentStatusMessage } from '../../mappers/status-message/current-status-message.mapper.js';

/** Path of the three routes: a UUID, else `400 request.invalid`. */
class StatusMessagePath extends zodDto(GetStatusMessageInternalParams) {}

/**
 * The user the verified internal token acts for. The guard has already refused any other actor,
 * so a missing user here is a defect of the wiring, answered like the guard would.
 *
 * @throws {ProblemException} `403 auth.actor-not-allowed` without a user actor.
 */
function actorUserId(): string {
  const context: OrganizationContext | undefined = getOrganizationContext();
  if (context?.actor.type !== 'user' || context.actor.id === null) {
    throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
  }
  return context.actor.id;
}

/**
 * The decimal status message version an optional `If-Match` names (`StatusMessageIfMatch`: one
 * quoted version without a leading zero, no list and no `*`), read with the header validator of
 * the route. It stays a string: a version above `Number.MAX_SAFE_INTEGER` is well-formed, never
 * the current one, and answers `412` with the current version once the account is checked.
 *
 * @throws {ProblemException} `400 request.invalid` with one issue on `If-Match` for any other value.
 */
function expectedVersionOf(
  validator: typeof SetStatusMessageInternalHeader | typeof ClearStatusMessageInternalHeader,
  header: string | undefined,
): string | undefined {
  if (header === undefined) return undefined;
  if (!validator.safeParse({ 'If-Match': header }).success) {
    throw new ProblemException({
      status: 400,
      code: 'request.invalid',
      details: { issues: [{ in: 'header', path: 'If-Match', code: 'invalid_format' }] },
    });
  }
  return header.slice(1, -1);
}

/**
 * `GET`, `PUT` and `DELETE /internal/v1/users/{userId}/status-message`, which the gateway calls for
 * `/v1/me/status-message` with the user the introspection returned. They accept the issuer
 * `api-gateway` only, with the actor `user`; an organization claim is ignored, the message belongs
 * to the account. Another id, or an unknown one, answers `404 user.not-found`. `ETag`
 * (`"<version>"`) is the status message version: set by the `EtagInterceptor` of the kit from the
 * body of `GET` and `PUT`, and here on the `204` of `DELETE`. `If-Match` is optional on `PUT` and
 * `DELETE`; another version answers `412 request.version-mismatch` with `details.version`. `GET`
 * ignores `If-None-Match` and `If-Modified-Since`: an expiry keeps the version, so a `304` would
 * keep an expired message alive in the caller.
 */
@Controller('internal/v1/users/:userId/status-message')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
export class StatusMessageController {
  // #region Constructor
  /** Binds the status message operations, provided by `AccountsModule`. */
  public constructor(
    private readonly getStatusMessage: GetStatusMessage,
    private readonly setStatusMessage: SetStatusMessage,
    private readonly clearStatusMessage: ClearStatusMessage,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Reads the current message, `null` when there is none or it expired, with its version, always
   * as a full `200`: the conditional headers are dropped so that Express never answers `304`.
   */
  @Get()
  public async read(
    @Param() path: StatusMessagePath,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentStatusMessage> {
    delete request.headers['if-none-match'];
    delete request.headers['if-modified-since'];
    const actor: string = actorUserId();
    const result = await answerRefusals(response, () =>
      this.getStatusMessage.execute({ actorUserId: actor, userId: path.userId }),
    );
    return toCurrentStatusMessage(result);
  }

  /** Saves the whole message and answers it with its version, the same one for an equal save. */
  @Put()
  public async save(
    @Param() path: StatusMessagePath,
    @Body() body: SetStatusMessageBody,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentStatusMessage> {
    const actor: string = actorUserId();
    const expectedVersion: string | undefined = expectedVersionOf(
      SetStatusMessageInternalHeader,
      ifMatch,
    );
    const result = await answerRefusals(response, () =>
      this.setStatusMessage.execute({
        actorUserId: actor,
        userId: path.userId,
        icon: body.icon,
        text: body.text,
        clearAfter: body.clearAfter,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      }),
    );
    return toCurrentStatusMessage(result);
  }

  /** Clears the current message, `204` either way, with the version after the clearing as `ETag`. */
  @Delete()
  @HttpCode(204)
  public async clear(
    @Param() path: StatusMessagePath,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const actor: string = actorUserId();
    const expectedVersion: string | undefined = expectedVersionOf(
      ClearStatusMessageInternalHeader,
      ifMatch,
    );
    const result = await answerRefusals(response, () =>
      this.clearStatusMessage.execute({
        actorUserId: actor,
        userId: path.userId,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      }),
    );
    response.setHeader('ETag', formatEtag(result.version));
  }
  // #endregion
}
