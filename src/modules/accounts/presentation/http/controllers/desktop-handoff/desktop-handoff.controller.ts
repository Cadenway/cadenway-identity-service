import type {
  DesktopHandoff,
  DesktopHandoffApproval,
  FederatedFlowStarted,
} from '@cadenway/contracts/types/internal/identity-service';
import {
  FinishDesktopHandoffSsoApprovalInternalBody,
  StartDesktopHandoffSsoApprovalInternalBody,
} from '@cadenway/contracts/validators/internal/identity-service';
import {
  getOrganizationContext,
  InternalAccess,
  ProblemException,
  ZodValidationPipe,
} from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import { Body, Controller, Header, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';

import { ApproveDesktopHandoff } from '../../../../application/use-cases/commands/desktop-handoff/approve-desktop-handoff/approve-desktop-handoff.use-case.js';
import type { ApproveDesktopHandoffOutput } from '../../../../application/use-cases/commands/desktop-handoff/approve-desktop-handoff/approve-desktop-handoff.output.js';
import type { RecordedApproval } from '../../../../application/models/desktop-handoff/recorded-approval.model.js';
import { FinishDesktopHandoffSsoApproval } from '../../../../application/use-cases/commands/desktop-handoff/finish-desktop-handoff-sso-approval/finish-desktop-handoff-sso-approval.use-case.js';
import { StartDesktopHandoffSsoApproval } from '../../../../application/use-cases/commands/desktop-handoff/start-desktop-handoff-sso-approval/start-desktop-handoff-sso-approval.use-case.js';
import { IssueDesktopHandoff } from '../../../../application/use-cases/commands/desktop-handoff/issue-desktop-handoff/issue-desktop-handoff.use-case.js';
import type { IssueDesktopHandoffOutput } from '../../../../application/use-cases/commands/desktop-handoff/issue-desktop-handoff/issue-desktop-handoff.output.js';
import { ApproveDesktopHandoffBody } from '../../dto/input/desktop-handoff/approve-desktop-handoff-body.dto.js';
import { DesktopHandoffPath } from '../../dto/input/desktop-handoff/desktop-handoff-path.dto.js';
import { IssueDesktopHandoffBody } from '../../dto/input/desktop-handoff/issue-desktop-handoff-body.dto.js';
import {
  answerRefusals,
  answerSsoRefusals,
} from '../../errors/authentication/account-refusal.problem.js';
import { DesktopHandoffEnabledGuard } from '../../guards/desktop-handoff/desktop-handoff-enabled.guard.js';

/**
 * Function actorUserId
 *
 * @description
 * The person of the verified internal token.
 *
 * @returns {string} The id of the actor.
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
 * Class DesktopHandoffController
 *
 * @description
 * The session-bound routes of the desktop sign-in handoff, for the API gateway on behalf of a
 * signed-in person: the approval by a proof, or by the company SSO through its start and finish, and
 * the issue of a code. While the handoff epoch is unset, every route answers `404 http.not-found`
 * (`DesktopHandoffEnabledGuard`). Nothing here logs a password, a code, a receipt or a challenge.
 */
@Controller('internal/v1/sessions')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'], organization: 'optional' })
@UseGuards(DesktopHandoffEnabledGuard)
export class DesktopHandoffController {
  // #region Properties
  /**
   * Property approve
   *
   * @description
   * Records an approval.
   *
   * @type {ApproveDesktopHandoff}
   * @readonly
   */
  private readonly approve: ApproveDesktopHandoff;

  /**
   * Property issue
   *
   * @description
   * Issues a code.
   *
   * @type {IssueDesktopHandoff}
   * @readonly
   */
  private readonly issue: IssueDesktopHandoff;

  /**
   * Property startSso
   *
   * @description
   * Starts the company SSO flow of an approval.
   *
   * @type {StartDesktopHandoffSsoApproval}
   * @readonly
   */
  private readonly startSso: StartDesktopHandoffSsoApproval;

  /**
   * Property finishSso
   *
   * @description
   * Redeems its receipt and records the approval.
   *
   * @type {FinishDesktopHandoffSsoApproval}
   * @readonly
   */
  private readonly finishSso: FinishDesktopHandoffSsoApproval;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the use cases.
   *
   * @param {ApproveDesktopHandoff} approve - The approval.
   * @param {IssueDesktopHandoff} issue - The issue.
   * @param {StartDesktopHandoffSsoApproval} startSso - The start of the company SSO approval.
   * @param {FinishDesktopHandoffSsoApproval} finishSso - Its finish.
   * @constructor
   */
  public constructor(
    approve: ApproveDesktopHandoff,
    issue: IssueDesktopHandoff,
    startSso: StartDesktopHandoffSsoApproval,
    finishSso: FinishDesktopHandoffSsoApproval,
  ) {
    this.approve = approve;
    this.issue = issue;
    this.startSso = startSso;
    this.finishSso = finishSso;
  }
  // #endregion

  // #region Methods
  /**
   * Method approveHandoff
   *
   * @description
   * `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals`.
   *
   * @param {DesktopHandoffPath} path - The session.
   * @param {ApproveDesktopHandoffBody} body - The challenge and the proof.
   * @param {Response} response - The response, for `Retry-After`.
   * @returns {Promise<DesktopHandoffApproval>} The approval.
   */
  @Post(':sessionId/desktop-handoff-approvals')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  public async approveHandoff(
    @Param() path: DesktopHandoffPath,
    @Body() body: ApproveDesktopHandoffBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DesktopHandoffApproval> {
    const actor: string = actorUserId();
    const approval: ApproveDesktopHandoffOutput = await answerRefusals(response, () =>
      this.approve.execute({
        actorUserId: actor,
        sessionId: path.sessionId,
        codeChallenge: body.codeChallenge,
        password: body.password ?? null,
        code: body.code ?? null,
        emailCode: body.emailCode ?? null,
      }),
    );
    return { approvalId: approval.approvalId, expiresAt: approval.expiresAt.toISOString() };
  }

  /**
   * Method startSsoApproval
   *
   * @description
   * `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso`: the identity provider
   * URL of a SAML `AuthnRequest` with `ForceAuthn="true"` and the browser binding of the flow, with
   * the answers of the company SSO re-authentication start.
   *
   * @param {DesktopHandoffPath} path - The session.
   * @param {z.output<typeof StartDesktopHandoffSsoApprovalInternalBody>} body - The challenge and
   * the optional `attemptSequence`.
   * @param {Response} response - The response, for `Retry-After`.
   * @returns {Promise<FederatedFlowStarted>} The redirect, the browser binding and the expiry.
   */
  @Post(':sessionId/desktop-handoff-approvals/sso')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  public async startSsoApproval(
    @Param() path: DesktopHandoffPath,
    @Body(new ZodValidationPipe(StartDesktopHandoffSsoApprovalInternalBody))
    body: z.output<typeof StartDesktopHandoffSsoApprovalInternalBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FederatedFlowStarted> {
    const actor: string = actorUserId();
    const result = await answerSsoRefusals(response, () =>
      this.startSso.execute({
        actorUserId: actor,
        sessionId: path.sessionId,
        codeChallenge: body.codeChallenge,
        attemptSequence: body.attemptSequence ?? null,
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
   * Method finishSsoApproval
   *
   * @description
   * `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso/finish`: the approval,
   * with the answers of the company SSO re-authentication finish.
   *
   * @param {DesktopHandoffPath} path - The session.
   * @param {z.output<typeof FinishDesktopHandoffSsoApprovalInternalBody>} body - The receipt and,
   * when enrolled, the authenticator code.
   * @param {Response} response - The response, for `Retry-After`.
   * @returns {Promise<DesktopHandoffApproval>} The approval.
   */
  @Post(':sessionId/desktop-handoff-approvals/sso/finish')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  public async finishSsoApproval(
    @Param() path: DesktopHandoffPath,
    @Body(new ZodValidationPipe(FinishDesktopHandoffSsoApprovalInternalBody))
    body: z.output<typeof FinishDesktopHandoffSsoApprovalInternalBody>,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DesktopHandoffApproval> {
    const actor: string = actorUserId();
    const approval: RecordedApproval = await answerSsoRefusals(response, () =>
      this.finishSso.execute({
        actorUserId: actor,
        sessionId: path.sessionId,
        receipt: body.receipt,
        code: body.code ?? null,
      }),
    );
    return { approvalId: approval.approvalId, expiresAt: approval.expiresAt.toISOString() };
  }

  /**
   * Method issueHandoff
   *
   * @description
   * `POST /internal/v1/sessions/{sessionId}/desktop-handoffs`.
   *
   * @param {DesktopHandoffPath} path - The issuing session.
   * @param {IssueDesktopHandoffBody} body - The challenge and the approval.
   * @param {Response} response - The response.
   * @returns {Promise<DesktopHandoff>} The code, once.
   */
  @Post(':sessionId/desktop-handoffs')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  public async issueHandoff(
    @Param() path: DesktopHandoffPath,
    @Body() body: IssueDesktopHandoffBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DesktopHandoff> {
    const actor: string = actorUserId();
    const issued: IssueDesktopHandoffOutput = await answerRefusals(response, () =>
      this.issue.execute({
        actorUserId: actor,
        sessionId: path.sessionId,
        codeChallenge: body.codeChallenge,
        approvalId: body.approvalId ?? null,
      }),
    );
    return { code: issued.code, expiresAt: issued.expiresAt.toISOString() };
  }
  // #endregion
}
