import type {
  EnabledSignInProviders,
  FederatedFlowStarted,
} from '@cadenway/contracts/types/internal/identity-service';
import { StartFederatedSignUpInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import {
  getOrganizationContext,
  InternalAccess,
  ProblemException,
  ZodValidationPipe,
} from '@cadenway/nest-common';
import { Body, Controller, Get, Header, HttpCode, Inject, Post } from '@nestjs/common';
import type { z } from 'zod';

import { StartSocialSignIn } from '../../../../application/use-cases/commands/federated-sign-in/start-social-sign-in/start-social-sign-in.use-case.js';
import { ListEnabledSignInProviders } from '../../../../application/use-cases/queries/federated-sign-in/list-enabled-sign-in-providers/list-enabled-sign-in-providers.use-case.js';

/** Browser-bound GitHub sign-up discovery and start. */
@Controller('internal/v1/auth/sign-up')
@InternalAccess({ issuers: ['api-gateway'], actors: ['anonymous'], organization: 'optional' })
export class FederatedSignUpController {
  // #region Constructor
  /** Receives the provider list and the browser-bound flow starter. */
  public constructor(
    private readonly listEnabled: ListEnabledSignInProviders,
    @Inject(StartSocialSignIn) private readonly startSocial: StartSocialSignIn | null,
  ) {}
  // #endregion

  // #region Methods
  /** Lists GitHub only when its OAuth client is configured. */
  @Get('providers')
  @Header('Cache-Control', 'private, no-store')
  public list(): EnabledSignInProviders {
    this.requireOrganizationFreeCaller();
    return {
      providers: this.listEnabled
        .execute()
        .filter((provider) => provider === 'github')
        .map((provider) => ({ provider })),
    };
  }

  /** Starts a flow after the caller has explicitly accepted the terms. */
  @Post('federated/start')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  public async start(
    @Body(new ZodValidationPipe(StartFederatedSignUpInternalBody))
    body: z.output<typeof StartFederatedSignUpInternalBody>,
  ): Promise<FederatedFlowStarted> {
    this.requireOrganizationFreeCaller();
    if (this.startSocial === null)
      throw new ProblemException({ status: 503, code: 'auth.federated-unavailable' });
    let result;
    try {
      result = await this.startSocial.execute(body);
    } catch (error) {
      let cause: unknown = error;
      for (let depth = 0; depth < 4 && typeof cause === 'object' && cause !== null; depth++) {
        if (
          'code' in cause &&
          typeof cause.code === 'string' &&
          /^(?:08[A-Z0-9]{3}|40001|40P01|53300|55P03|57014|57P0[123]|ECONNREFUSED|ECONNRESET|ETIMEDOUT)$/u.test(
            cause.code,
          )
        ) {
          throw new ProblemException({ status: 503, code: 'auth.federated-unavailable' });
        }
        cause = 'cause' in cause ? cause.cause : undefined;
      }
      throw error;
    }
    if (result.kind !== 'started') {
      throw new ProblemException({ status: 503, code: 'auth.federated-unavailable' });
    }
    return {
      authorizationUrl: result.authorizationUrl,
      browserBinding: result.browserBinding,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  private requireOrganizationFreeCaller(): void {
    const context = getOrganizationContext();
    if (context !== undefined && context.organizationId !== null) {
      throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
    }
  }
  // #endregion
}
