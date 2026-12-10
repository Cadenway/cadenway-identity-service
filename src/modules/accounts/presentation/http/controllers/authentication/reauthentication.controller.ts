import type {
  FederatedFlowStarted,
  ReauthenticationEmailCodeSent,
  RecentAuthentication,
} from '@cadenway/contracts/types/internal/identity-service';
import {
  FinishSsoReauthenticationInternalBody,
  StartSsoReauthenticationInternalBody,
} from '@cadenway/contracts/validators/internal/identity-service';
import {
  getOrganizationContext,
  InternalAccess,
  ProblemException,
  ZodValidationPipe,
} from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import { Body, Controller, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';

import { MembershipUnverifiable } from '../../../../application/models/federated-sign-in/membership-unverifiable.model.js';
import type { RecentAuthentication as RecentAuthenticationModel } from '../../../../application/models/sessions/recent-authentication.model.js';
import { FinishSsoReauthentication } from '../../../../application/use-cases/commands/federated-sign-in/finish-sso-reauthentication/finish-sso-reauthentication.use-case.js';
import { StartSsoReauthentication } from '../../../../application/use-cases/commands/federated-sign-in/start-sso-reauthentication/start-sso-reauthentication.use-case.js';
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
 * Runs a use case that reads a SAML membership from organization-service, answering
 * `503 organization.unavailable` when it cannot be read and the refusals of the contract otherwise.
 *
 * @param response - The response, for `Retry-After`.
 * @param work - The call of the use case.
 * @returns What the use case resolved with.
 */
async function answerSsoRefusals<TResult>(
  response: Response,
  work: () => Promise<TResult>,
): Promise<TResult> {
  try {
    return await answerRefusals(response, work);
  } catch (error) {
    if (error instanceof MembershipUnverifiable) {
      throw new ProblemException({ status: 503, code: 'organization.unavailable' });
    }
    throw error;
  }
}

/**
 * Class ReauthenticationController
 *
 * @description
 * `POST /internal/v1/sessions/{sessionId}/reauthentication`, for `POST /v1/auth/reauthentication`,
 * with the session the introspection returned. Password and code confirmation record recent
 * authentication through Sessions. Email delivery is requested separately and uses the verified
 * address from Accounts. An account of the company SSO only confirms at its SAML identity provider
 * through the `sso` start and finish. Issuer `api-gateway`, actor `user`.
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
   * @param {StartSsoReauthentication} startSsoReauthentication - Starts the company SSO proof.
   * @param {FinishSsoReauthentication} finishSsoReauthentication - Redeems its receipt.
   * @constructor
   */
  public constructor(
    reauthenticate: Reauthenticate,
    private readonly reauthenticateWithEmailCode: ReauthenticateWithEmailCode,
    private readonly requestReauthenticationEmailCode: RequestReauthenticationEmailCode,
    private readonly startSsoReauthentication: StartSsoReauthentication,
    private readonly finishSsoReauthentication: FinishSsoReauthentication,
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

  /**
   * `POST .../{sessionId}/reauthentication/sso`: the identity provider URL of a SAML
   * `AuthnRequest` with `ForceAuthn="true"` and the browser binding of the flow;
   * `403 auth.reauthentication-required`, `404 session.not-found`,
   * `409 auth.sso-reauthentication-superseded` when a newer flow of the session is kept,
   * `422 auth.sso-reauthentication-failed` when no SAML link passed the membership check of
   * organization-service, `503 organization.unavailable` or `auth.federated-unavailable`. The body
   * is optional: a gateway that sends none starts without `attemptSequence`, as before.
   *
   * @param path - The session of the request.
   * @param body - The optional body, with the `attemptSequence` of the public start.
   * @param response - The response, for `Retry-After`.
   * @returns The redirect, the browser binding and the expiry of the flow.
   */
  @Post(':sessionId/reauthentication/sso')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  public async startSso(
    @Param() path: ReauthenticatePath,
    @Body(new ZodValidationPipe(StartSsoReauthenticationInternalBody.optional()))
    body: z.output<typeof StartSsoReauthenticationInternalBody> | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FederatedFlowStarted> {
    const actor: string = actorUserId();
    const result = await answerSsoRefusals(response, () =>
      this.startSsoReauthentication.execute({
        actorUserId: actor,
        sessionId: path.sessionId,
        attemptSequence: body?.attemptSequence ?? null,
      }),
    );
    if (result.kind !== 'started') {
      throw new ProblemException({ status: 503, code: 'auth.federated-unavailable' });
    }
    return {
      authorizationUrl: result.authorizationUrl,
      browserBinding: result.browserBinding,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  /**
   * `POST .../{sessionId}/reauthentication/sso/finish`: the window of the session;
   * `403 auth.reauthentication-required`, `404 session.not-found`, `409 auth.two-step-not-enabled`,
   * `422 auth.sso-reauthentication-expired`, `auth.sso-reauthentication-failed` or
   * `auth.two-step-code-invalid`, `429 auth.two-step-locked`, `503 organization.unavailable`.
   *
   * @param path - The session of the request.
   * @param body - The receipt and, when enrolled, the authenticator code.
   * @param response - The response, for `Retry-After`.
   * @returns The recent authentication and when it ends.
   */
  @Post(':sessionId/reauthentication/sso/finish')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  public async finishSso(
    @Param() path: ReauthenticatePath,
    @Body(new ZodValidationPipe(FinishSsoReauthenticationInternalBody))
    body: z.output<typeof FinishSsoReauthenticationInternalBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RecentAuthentication> {
    const actor: string = actorUserId();
    const recent: RecentAuthenticationModel = await answerSsoRefusals(response, () =>
      this.finishSsoReauthentication.execute({
        actorUserId: actor,
        sessionId: path.sessionId,
        receipt: body.receipt,
        code: body.code ?? null,
      }),
    );
    return {
      authenticatedAt: recent.authenticatedAt.toISOString(),
      expiresAt: recent.expiresAt.toISOString(),
    };
  }
  // #endregion
}
