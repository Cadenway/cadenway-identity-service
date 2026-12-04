import type { RecentAuthentication } from '@cadenway/contracts/types/internal/identity-service';
import { getOrganizationContext, InternalAccess, ProblemException } from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import { Controller, Get, Header, Param, Res } from '@nestjs/common';
import type { Response } from 'express';

import type { RecentAuthentication as RecentAuthenticationModel } from '../../../../application/models/sessions/recent-authentication.model.js';
import { GetAccountRecentAuthentication } from '../../../../application/use-cases/queries/authentication/get-account-recent-authentication/get-account-recent-authentication.use-case.js';
import { GetRecentAuthenticationPath } from '../../dto/input/authentication/get-recent-authentication-path.dto.js';
import { answerRefusals } from '../../errors/authentication/account-refusal.problem.js';

/** Reads the window of the gateway's verified session before a guarded organization operation. */
@Controller('internal/v1/sessions')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
export class RecentAuthenticationController {
  // #region Constructor
  /** Binds the account-owned read for the gateway. */
  public constructor(private readonly getRecentAuthentication: GetAccountRecentAuthentication) {}
  // #endregion

  // #region Methods
  /** Returns the existing window, or the proofs the account requires to open one. */
  @Get(':sessionId/recent-authentication')
  @Header('Cache-Control', 'private, no-store')
  public async recentAuthentication(
    @Param() path: GetRecentAuthenticationPath,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RecentAuthentication> {
    const context: OrganizationContext | undefined = getOrganizationContext();
    if (context?.actor.type !== 'user' || context.actor.id === null) {
      throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
    }
    const userId: string = context.actor.id;
    const window: RecentAuthenticationModel = await answerRefusals(response, () =>
      this.getRecentAuthentication.execute({ userId, sessionId: path.sessionId }),
    );
    return {
      authenticatedAt: window.authenticatedAt.toISOString(),
      expiresAt: window.expiresAt.toISOString(),
    };
  }
  // #endregion
}
