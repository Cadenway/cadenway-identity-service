import type { DesktopHandoffSessionIssued } from '@cadenway/contracts/types/internal/identity-service';
import { InternalAccess, ProblemException } from '@cadenway/nest-common';
import { Body, Controller, Header, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';

import { MembershipUnverifiable } from '../../../../application/models/federated-sign-in/membership-unverifiable.model.js';
import type { RedeemDesktopHandoffOutput } from '../../../../application/use-cases/commands/desktop-handoff/redeem-desktop-handoff/redeem-desktop-handoff.output.js';
import { RedeemDesktopHandoff } from '../../../../application/use-cases/commands/desktop-handoff/redeem-desktop-handoff/redeem-desktop-handoff.use-case.js';
import { RedeemDesktopHandoffBody } from '../../dto/input/desktop-handoff/redeem-desktop-handoff-body.dto.js';
import { answerRefusals } from '../../errors/authentication/account-refusal.problem.js';
import { DesktopHandoffEnabledGuard } from '../../guards/desktop-handoff/desktop-handoff-enabled.guard.js';
import { toDesktopHandoffSessionIssued } from '../../mappers/desktop-handoff/desktop-handoff-session-issued.mapper.js';

/**
 * Class DesktopHandoffRedemptionController
 *
 * @description
 * `POST /internal/v1/auth/desktop-handoffs/redemption`, for the API gateway on behalf of the
 * desktop application, which has no session yet (actor `anonymous`). Every refusal is
 * `422 auth.desktop-handoff-refused`; a SAML source membership that cannot be verified is
 * `503 organization.unavailable`; while the handoff epoch is unset, `404 http.not-found`. Neither
 * the code nor the verifier is logged.
 */
@Controller('internal/v1/auth')
@InternalAccess({ issuers: ['api-gateway'], actors: ['anonymous'], organization: 'optional' })
@UseGuards(DesktopHandoffEnabledGuard)
export class DesktopHandoffRedemptionController {
  // #region Properties
  /**
   * Property redeem
   *
   * @description
   * Redeems a code.
   *
   * @type {RedeemDesktopHandoff}
   * @readonly
   */
  private readonly redeem: RedeemDesktopHandoff;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use case.
   *
   * @param {RedeemDesktopHandoff} redeem - The redemption.
   * @constructor
   */
  public constructor(redeem: RedeemDesktopHandoff) {
    this.redeem = redeem;
  }
  // #endregion

  // #region Methods
  /**
   * Method redeemHandoff
   *
   * @description
   * Opens the desktop session.
   *
   * @param {RedeemDesktopHandoffBody} body - The code, the verifier and the client.
   * @param {Response} response - The response.
   * @returns {Promise<DesktopHandoffSessionIssued>} The session, its token and the account.
   * @throws {ProblemException} `503 organization.unavailable` when the SAML source membership
   * cannot be verified.
   */
  @Post('desktop-handoffs/redemption')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  public async redeemHandoff(
    @Body() body: RedeemDesktopHandoffBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DesktopHandoffSessionIssued> {
    let redeemed: RedeemDesktopHandoffOutput;
    try {
      redeemed = await answerRefusals(response, () =>
        this.redeem.execute({
          code: body.code,
          codeVerifier: body.codeVerifier,
          client: body.client,
        }),
      );
    } catch (error) {
      if (error instanceof MembershipUnverifiable) {
        throw new ProblemException({ status: 503, code: 'organization.unavailable' });
      }
      throw error;
    }
    return toDesktopHandoffSessionIssued(redeemed);
  }
  // #endregion
}
