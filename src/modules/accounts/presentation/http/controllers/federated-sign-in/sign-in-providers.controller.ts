import type {
  FederatedFlowStarted,
  LinkedSignInProvider,
  LinkedSignInProviders,
} from '@cadenway/contracts/types/internal/identity-service';
import { getOrganizationContext, InternalAccess, ProblemException } from '@cadenway/nest-common';
import { Body, Controller, Get, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';

import { MembershipUnverifiable } from '../../../../application/models/federated-sign-in/membership-unverifiable.model.js';
import { FinishSignInProviderLink } from '../../../../application/use-cases/commands/federated-sign-in/finish-sign-in-provider-link/finish-sign-in-provider-link.use-case.js';
import { StartSignInProviderLink } from '../../../../application/use-cases/commands/federated-sign-in/start-sign-in-provider-link/start-sign-in-provider-link.use-case.js';
import { UnlinkSignInProvider } from '../../../../application/use-cases/commands/federated-sign-in/unlink-sign-in-provider/unlink-sign-in-provider.use-case.js';
import { ListLinkedSignInProviders } from '../../../../application/use-cases/queries/federated-sign-in/list-linked-sign-in-providers/list-linked-sign-in-providers.use-case.js';
import { FinishSignInProviderLinkBody } from '../../dto/input/federated-sign-in/finish-sign-in-provider-link-body.dto.js';
import { SignInProviderAccountPath } from '../../dto/input/federated-sign-in/sign-in-provider-account-path.dto.js';
import { StartSignInProviderLinkBody } from '../../dto/input/federated-sign-in/start-sign-in-provider-link-body.dto.js';
import { UnlinkSignInProviderBody } from '../../dto/input/federated-sign-in/unlink-sign-in-provider-body.dto.js';
import { UnlinkSignInProviderPath } from '../../dto/input/federated-sign-in/unlink-sign-in-provider-path.dto.js';
import { answerRefusals } from '../../errors/authentication/account-refusal.problem.js';
import {
  toLinkedSignInProvider,
  toLinkedSignInProviders,
} from '../../mappers/federated-sign-in/linked-sign-in-provider.mapper.js';

/**
 * The user the verified internal token acts for; the guard has refused any other actor. The routes
 * are account-level ("Internal token: actor `user`, no organization"): a token that names an
 * organization answers `403 auth.actor-not-allowed`, as the enabled-provider list does.
 */
function actorUserId(): string {
  const context = getOrganizationContext();
  if (
    context?.actor.type !== 'user' ||
    context.actor.id === null ||
    context.organizationId !== null
  ) {
    throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
  }
  return context.actor.id;
}

/**
 * The sign-in providers of an account (`openapi/internal/identity-service.yaml`, tag
 * `sign-in-providers`; Compte › Sécurité, card "Fournisseurs de connexion"): the list, the start
 * and the finish of a link, and its removal. Issuer `api-gateway` only, actor `user`, no
 * organization (a token that carries one is refused before any use case runs); the account of the
 * path must be the actor and the session of the body an open session of the actor. The browser
 * binding and the receipt are secrets: nothing here logs them.
 */
@Controller('internal/v1/users')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
export class SignInProvidersController {
  // #region Constructor
  /** Binds the four use cases of the card. */
  public constructor(
    private readonly listLinked: ListLinkedSignInProviders,
    private readonly startLink: StartSignInProviderLink,
    private readonly finishLink: FinishSignInProviderLink,
    private readonly unlinkProvider: UnlinkSignInProvider,
  ) {}
  // #endregion

  // #region Methods
  /** `GET .../{userId}/sign-in-providers`: `200` with the card; `404 user.not-found`. */
  @Get(':userId/sign-in-providers')
  @Header('Cache-Control', 'private, no-store')
  public async list(
    @Param() path: SignInProviderAccountPath,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LinkedSignInProviders> {
    const actor = actorUserId();
    return toLinkedSignInProviders(
      await answerRefusals(response, () =>
        this.listLinked.execute({ actorUserId: actor, userId: path.userId }),
      ),
    );
  }

  /**
   * `POST .../{userId}/sign-in-providers/linking`: `200` with the redirect and the browser
   * binding; `403 auth.reauthentication-required`, `404`, `409 auth.provider-not-enabled` or
   * `auth.provider-already-linked`, `503 auth.federated-unavailable`.
   */
  @Post(':userId/sign-in-providers/linking')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  public async start(
    @Param() path: SignInProviderAccountPath,
    @Body() body: StartSignInProviderLinkBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FederatedFlowStarted> {
    const actor = actorUserId();
    const result = await answerRefusals(response, () =>
      this.startLink.execute({
        actorUserId: actor,
        userId: path.userId,
        sessionId: body.sessionId,
        provider: body.provider,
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
   * `POST .../{userId}/sign-in-providers/linking/finish`: `201` with the link and its `Location`;
   * `404`, `409 auth.provider-not-enabled`, `auth.provider-already-linked` or
   * `auth.provider-account-linked-elsewhere`, `422 auth.provider-link-expired`,
   * `auth.provider-link-cancelled` or `auth.provider-link-failed`.
   */
  @Post(':userId/sign-in-providers/linking/finish')
  @HttpCode(201)
  @Header('Cache-Control', 'private, no-store')
  public async finish(
    @Param() path: SignInProviderAccountPath,
    @Body() body: FinishSignInProviderLinkBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LinkedSignInProvider> {
    const actor = actorUserId();
    const linked = await answerRefusals(response, () =>
      this.finishLink.execute({
        actorUserId: actor,
        userId: path.userId,
        sessionId: body.sessionId,
        receipt: body.receipt,
        client: body.client,
      }),
    );
    response.setHeader(
      'Location',
      `/internal/v1/users/${path.userId}/sign-in-providers/${linked.provider}`,
    );
    return toLinkedSignInProvider(linked);
  }

  /**
   * `POST .../{userId}/sign-in-providers/{provider}/unlink`: `204`;
   * `403 auth.reauthentication-required`, `404 user.not-found`, `session.not-found` or
   * `sign-in-provider.not-found`, `409 auth.last-sign-in-method`, `503 organization.unavailable`.
   */
  @Post(':userId/sign-in-providers/:provider/unlink')
  @HttpCode(204)
  public async unlink(
    @Param() path: UnlinkSignInProviderPath,
    @Body() body: UnlinkSignInProviderBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const actor = actorUserId();
    try {
      await answerRefusals(response, () =>
        this.unlinkProvider.execute({
          actorUserId: actor,
          userId: path.userId,
          sessionId: body.sessionId,
          provider: path.provider,
          client: body.client,
        }),
      );
    } catch (error) {
      if (error instanceof MembershipUnverifiable) {
        throw new ProblemException({ status: 503, code: 'organization.unavailable' });
      }
      throw error;
    }
  }
  // #endregion
}
