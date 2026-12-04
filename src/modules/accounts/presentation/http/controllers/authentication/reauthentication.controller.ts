import type {
  ReauthenticationEmailCodeSent,
  RecentAuthentication,
} from '@cadenway/contracts/types/internal/identity-service';
import { getOrganizationContext, InternalAccess, ProblemException } from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import { Body, Controller, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';

import type { RecentAuthentication as RecentAuthenticationModel } from '../../../../application/models/sessions/recent-authentication.model.js';
import { Reauthenticate } from '../../../../application/use-cases/commands/authentication/reauthenticate/reauthenticate.use-case.js';
import { ReauthenticateWithEmailCode } from '../../../../application/use-cases/commands/authentication/reauthenticate-with-email-code/reauthenticate-with-email-code.use-case.js';
import { RequestReauthenticationEmailCode } from '../../../../application/use-cases/commands/authentication/request-reauthentication-email-code/request-reauthentication-email-code.use-case.js';
import { ReauthenticateBody } from '../../dto/input/authentication/reauthenticate-body.dto.js';
import { ReauthenticatePath } from '../../dto/input/authentication/reauthenticate-path.dto.js';
import { answerRefusals } from '../../errors/authentication/account-refusal.problem.js';

/**
 * Function actorUserId
 *
 * @description
 * The user the verified internal token acts for. The guard has already refused any other actor,
 * so a missing user here is a defect of the wiring, answered like the guard would.
 *
 * @returns {string} The id of the user.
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
 * Class ReauthenticationController
 *
 * @description
 * `POST /internal/v1/sessions/{sessionId}/reauthentication`, for `POST /v1/auth/reauthentication`,
 * with the session the introspection returned. Password and code confirmation record recent
 * authentication through Sessions. Email delivery is requested separately and uses the verified
 * address from Accounts. Issuer `api-gateway`, actor `user`.
 */
@Controller('internal/v1/sessions')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
export class ReauthenticationController {
  // #region Properties
  /**
   * Property reauthenticate
   *
   * @description
   * Use case of the confirmation of the password.
   *
   * @type {Reauthenticate}
   * @readonly
   */
  private readonly reauthenticate: Reauthenticate;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use case, provided by `AccountsModule`.
   *
   * @param {Reauthenticate} reauthenticate - Confirms a password or authenticator code.
   * @param {ReauthenticateWithEmailCode} reauthenticateWithEmailCode - Confirms the email challenge.
   * @param {RequestReauthenticationEmailCode} requestReauthenticationEmailCode - Sends a code.
   * @constructor
   */
  public constructor(
    reauthenticate: Reauthenticate,
    private readonly reauthenticateWithEmailCode: ReauthenticateWithEmailCode,
    private readonly requestReauthenticationEmailCode: RequestReauthenticationEmailCode,
  ) {
    this.reauthenticate = reauthenticate;
  }
  // #endregion

  // #region Methods
  /**
   * Method confirm
   *
   * @description
   * Confirms the method required by Accounts and returns the resulting window of the session.
   *
   * @param {ReauthenticatePath} path - The session of the request.
   * @param {ReauthenticateBody} body - The password or the code.
   * @param {Response} response - The response, for `Retry-After`.
   * @returns {Promise<RecentAuthentication>} The recent authentication and when it ends.
   */
  @Post(':sessionId/reauthentication')
  @HttpCode(200)
  public async confirm(
    @Param() path: ReauthenticatePath,
    @Body() body: ReauthenticateBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RecentAuthentication> {
    const actor: string = actorUserId();
    const { sessionId } = path;
    const { password, code, emailCode } = body;
    const recent: RecentAuthenticationModel = await answerRefusals(response, () =>
      emailCode === undefined
        ? this.reauthenticate.execute({
            actorUserId: actor,
            sessionId,
            password: password ?? null,
            code: code ?? null,
          })
        : this.reauthenticateWithEmailCode.execute({
            actorUserId: actor,
            sessionId,
            emailCode,
            code: code ?? null,
          }),
    );
    return {
      authenticatedAt: recent.authenticatedAt.toISOString(),
      expiresAt: recent.expiresAt.toISOString(),
    };
  }

  /**
   * Issues a confirmation code for the session, without changing its recent authentication.
   *
   * @param path - The session of the request.
   * @param response - The response for Retry-After.
   * @returns The verified recipient and the validity of the code.
   */
  @Post(':sessionId/reauthentication/email-code')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  public async requestEmailCode(
    @Param() path: ReauthenticatePath,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReauthenticationEmailCodeSent> {
    const actorUserIdOfRequest: string = actorUserId();
    const delivery = await answerRefusals(response, () =>
      this.requestReauthenticationEmailCode.execute({
        actorUserId: actorUserIdOfRequest,
        sessionId: path.sessionId,
      }),
    );
    return {
      email: delivery.email,
      expiresAt: delivery.expiresAt.toISOString(),
      resendAvailableAt: delivery.resendAvailableAt.toISOString(),
    };
  }
  // #endregion
}
