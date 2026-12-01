import type { VerifiedEmail } from '@cadenway/contracts/types/internal/identity-service';
import {
  GetVerifiedEmailInternalParams,
  GetVerifiedEmailInternalResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import {
  InternalAccess,
  ProblemException,
  getOrganizationContext,
  principalOf,
  zodDto,
} from '@cadenway/nest-common';
import { Controller, Get, Param, Req } from '@nestjs/common';
import type { Request } from 'express';

import { GetNotificationRecipient } from '../../../../application/use-cases/queries/accounts/get-notification-recipient/get-notification-recipient.use-case.js';

class VerifiedEmailPath extends zodDto(GetVerifiedEmailInternalParams) {}

/**
 * Constant verifiedEmailCallers
 *
 * @description
 * The issuers `getVerifiedEmailInternal` accepts, each only with its own unscoped `system` actor:
 * Organization for its invitation operations and Billing for its sales requests.
 *
 * @type {readonly ['organization-service', 'billing-service']}
 */
const verifiedEmailCallers = ['organization-service', 'billing-service'] as const;

/**
 * Class VerifiedEmailController
 *
 * @description
 * `GET /internal/v1/users/{userId}/verified-email`: gives Organization (addressed invitations) and
 * Billing (the sales request e-mail) the current verified address of the authenticated actor of
 * their operation. The kit's guard refuses any other issuer (`403 auth.issuer-not-allowed`); the
 * route then refuses an actor that is not the unscoped `system` actor named after the issuer of its
 * token, or a token carrying an organization, a role or scopes (`403 auth.actor-not-allowed`).
 */
@Controller('internal/v1/users/:userId/verified-email')
@InternalAccess({ issuers: verifiedEmailCallers, actors: ['system'], organization: 'optional' })
export class VerifiedEmailController {
  // #region Constructor
  /** Binds the lookup for the account's current verified email. */
  public constructor(private readonly verifiedAccounts: GetNotificationRecipient) {}
  // #endregion

  // #region Methods
  /** Returns only the verified email to the caller's own unscoped system actor. */
  @Get()
  public async read(
    @Param() { userId }: VerifiedEmailPath,
    @Req() request: Request,
  ): Promise<VerifiedEmail> {
    const context = getOrganizationContext();
    const issuer = principalOf(request)?.issuer;
    if (
      issuer === undefined ||
      !(verifiedEmailCallers as readonly string[]).includes(issuer) ||
      context?.actor.type !== 'system' ||
      context.actor.id !== issuer ||
      context.organizationId !== null ||
      context.role !== null ||
      context.scopes.length !== 0
    ) {
      throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
    }
    if (
      Object.keys(request.query).length !== 0 ||
      Number(request.headers['content-length'] ?? 0) !== 0 ||
      request.headers['transfer-encoding'] !== undefined
    ) {
      throw new ProblemException({ status: 400, code: 'request.invalid' });
    }
    delete request.headers['if-none-match'];
    delete request.headers['if-modified-since'];

    const account = await this.verifiedAccounts.execute(userId).catch(() => {
      throw new ProblemException({ status: 503, code: 'upstream.unavailable' });
    });
    if (account === null) throw new ProblemException({ status: 404, code: 'user.not-found' });
    const response = GetVerifiedEmailInternalResponse.safeParse({ email: account.email });
    if (!response.success) {
      throw new ProblemException({ status: 503, code: 'upstream.unavailable' });
    }
    return response.data;
  }
  // #endregion
}
