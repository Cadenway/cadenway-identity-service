import type { CurrentStatusMessage } from '@cadenway/contracts/types/internal/identity-service';
import {
  ClearStatusMessageInternalHeader,
  GetStatusMessageInternalParams,
  SetStatusMessageInternalBody,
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
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';

import { ClearStatusMessage } from '../../../../application/use-cases/commands/status-message/clear-status-message/clear-status-message.use-case.js';
import { SetStatusMessage } from '../../../../application/use-cases/commands/status-message/set-status-message/set-status-message.use-case.js';
import { GetStatusMessage } from '../../../../application/use-cases/queries/status-message/get-status-message/get-status-message.use-case.js';
import { answerRefusals } from '../../errors/authentication/account-refusal.problem.js';
import { toCurrentStatusMessage } from '../../mappers/status-message/current-status-message.mapper.js';

/** Path of the three routes: a UUID, else `400 request.invalid`. */
class StatusMessagePath extends zodDto(GetStatusMessageInternalParams) {}

/**
 * Body of `PUT`, `StatusMessageInput` of the contract: every member required, no other one, the
 * text of 80 UTF-16 code units at most with one visible character on one line.
 */
class StatusMessageBody extends zodDto(SetStatusMessageInternalBody) {}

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
 * The status message version an optional `If-Match` names (`StatusMessageIfMatch`: one quoted
 * version, no list and no `*`), read with the header validator of the route.
 *
 * @throws {ProblemException} `400 request.invalid` with one issue on `If-Match` for any other value.
 */
function expectedVersionOf(
  validator: typeof SetStatusMessageInternalHeader | typeof ClearStatusMessageInternalHeader,
  header: string | undefined,
): number | undefined {
  if (header === undefined) return undefined;
  const valid: boolean = validator.safeParse({ 'If-Match': header }).success;
  const version: number = valid ? Number(header.slice(1, -1)) : Number.NaN;
  if (!Number.isSafeInteger(version)) {
    throw new ProblemException({
      status: 400,
      code: 'request.invalid',
      details: { issues: [{ in: 'header', path: 'If-Match', code: 'invalid_format' }] },
    });
  }
  return version;
}

/**
 * `GET`, `PUT` and `DELETE /internal/v1/users/{userId}/status-message`, which the gateway calls for
 * `/v1/me/status-message` with the user the introspection returned. They accept the issuer
 * `api-gateway` only, with the actor `user`; an organization claim is ignored, the message belongs
 * to the account. Another id, or an unknown one, answers `404 user.not-found`. `ETag`
 * (`"<version>"`) is the status message version: set by the `EtagInterceptor` of the kit from the
 * body of `GET` and `PUT`, and here on the `204` of `DELETE`. `If-Match` is optional on `PUT` and
 * `DELETE`; another version answers `412 request.version-mismatch` with `details.version`.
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
  /** Reads the current message, `null` when there is none or it expired, with its version. */
  @Get()
  public async read(
    @Param() path: StatusMessagePath,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentStatusMessage> {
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
    @Body() body: StatusMessageBody,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentStatusMessage> {
    const actor: string = actorUserId();
    const expectedVersion: number | undefined = expectedVersionOf(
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
    const expectedVersion: number | undefined = expectedVersionOf(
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
