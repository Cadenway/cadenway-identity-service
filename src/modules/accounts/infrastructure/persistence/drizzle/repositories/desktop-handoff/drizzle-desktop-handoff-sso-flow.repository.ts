import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';

import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import type { ApprovalFlowTerms } from '../../../../../application/models/desktop-handoff/approval-flow-terms.model.js';
import flows from '../../schemas/desktop-handoff/desktop-handoff-sso-flow.schema.js';

/**
 * Interface StoredApprovalFlow
 *
 * @description
 * A company SSO flow of a desktop approval, with the version it was read at and the terms of its
 * start.
 */
interface StoredApprovalFlow {
  // #region Properties
  /**
   * Property flow
   *
   * @description
   * The flow.
   *
   * @type {FederatedSignInFlow}
   * @readonly
   */
  readonly flow: FederatedSignInFlow;

  /**
   * Property version
   *
   * @description
   * The version of the row.
   *
   * @type {number}
   * @readonly
   */
  readonly version: number;

  /**
   * Property approval
   *
   * @description
   * The challenge and the epoch of its start.
   *
   * @type {ApprovalFlowTerms}
   * @readonly
   */
  readonly approval: ApprovalFlowTerms;
  // #endregion
}

/**
 * Class DrizzleDesktopHandoffSsoFlowRepository
 *
 * @description
 * The company SSO flows of the desktop approvals in `desktop_handoff_sso_flows`, with the same
 * rules as the re-authentication flows of `federated_sign_in_flows`: a row is read for update by a
 * digest, and replaced only from the version and the phase it was read at.
 */
export class DrizzleDesktopHandoffSsoFlowRepository {
  // #region Properties
  /**
   * Property db
   *
   * @description
   * The Drizzle database of the transaction.
   *
   * @type {TransactionDatabase}
   * @readonly
   */
  private readonly db: TransactionDatabase;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Binds the repository to a transaction.
   *
   * @param {TransactionDatabase} db - The Drizzle database of the transaction.
   * @constructor
   */
  public constructor(db: TransactionDatabase) {
    this.db = db;
  }
  // #endregion

  // #region Methods
  /**
   * Method insert
   *
   * @description
   * Stores an open re-authentication flow with the terms of the approval it is for, after deleting
   * the expired flows of its account.
   *
   * @param {FederatedSignInFlow} flow - The open flow.
   * @param {number | null} attemptSequence - The `attemptSequence` of the start, or `null`.
   * @param {ApprovalFlowTerms} approval - The challenge and the epoch of the start.
   * @returns {Promise<void>} Once stored.
   */
  public async insert(
    flow: FederatedSignInFlow,
    attemptSequence: number | null,
    approval: ApprovalFlowTerms,
  ): Promise<void> {
    const state = flow.snapshot;
    const binding = state.reauthentication;
    if (state.phase.kind !== 'open' || binding === undefined) {
      throw new Error('Only an open re-authentication flow can approve a desktop handoff.');
    }
    await this.db
      .delete(flows)
      .where(and(eq(flows.userId, binding.userId), lte(flows.expiresAt, sql`now()`)));
    await this.db.insert(flows).values({
      id: state.id,
      userId: binding.userId,
      sessionId: binding.sessionId,
      stateHash: state.stateHash,
      state,
      codeChallenge: approval.codeChallenge,
      epoch: approval.epoch,
      attemptSequence,
      expiresAt: new Date(state.expiresAtMs),
    });
  }

  /**
   * Method findByStateHash
   *
   * @description
   * Locks the flow of a RelayState digest.
   *
   * @param {string} stateHash - The digest.
   * @returns {Promise<StoredApprovalFlow | null>} The flow, or `null`.
   */
  public async findByStateHash(stateHash: string): Promise<StoredApprovalFlow | null> {
    const rows = await this.db
      .select()
      .from(flows)
      .where(eq(flows.stateHash, stateHash))
      .limit(1)
      .for('update');
    return restore(rows[0]);
  }

  /**
   * Method findByReceiptHash
   *
   * @description
   * Locks the flow of a receipt digest.
   *
   * @param {string} receiptHash - The digest.
   * @returns {Promise<StoredApprovalFlow | null>} The flow, or `null`.
   */
  public async findByReceiptHash(receiptHash: string): Promise<StoredApprovalFlow | null> {
    const rows = await this.db
      .select()
      .from(flows)
      .where(eq(flows.receiptHash, receiptHash))
      .limit(1)
      .for('update');
    return restore(rows[0]);
  }

  /**
   * Method newestAttemptSequence
   *
   * @description
   * The highest `attemptSequence` of the unexpired flows of a session, every flow of the session
   * locked before its expiry is compared.
   *
   * @param {string} sessionId - The session.
   * @param {Date} now - The time of the start.
   * @returns {Promise<number | null>} The sequence, or `null`.
   */
  public async newestAttemptSequence(sessionId: string, now: Date): Promise<number | null> {
    const rows = await this.db
      .select({ attemptSequence: flows.attemptSequence, expiresAt: flows.expiresAt })
      .from(flows)
      .where(eq(flows.sessionId, sessionId))
      .for('update');
    let newest: number | null = null;
    for (const { attemptSequence, expiresAt } of rows) {
      if (attemptSequence === null || expiresAt.getTime() <= now.getTime()) continue;
      newest = newest === null ? attemptSequence : Math.max(newest, attemptSequence);
    }
    return newest;
  }

  /**
   * Method lock
   *
   * @description
   * Locks a flow by its id.
   *
   * @param {string} id - The flow.
   * @returns {Promise<boolean>} Whether it is still kept.
   */
  public async lock(id: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: flows.id })
      .from(flows)
      .where(eq(flows.id, id))
      .for('update');
    return rows.length > 0;
  }

  /**
   * Method deleteSessionFlows
   *
   * @description
   * Deletes the desktop approval flows of a session.
   *
   * @param {string} sessionId - The session.
   * @returns {Promise<void>} Once deleted.
   */
  public async deleteSessionFlows(sessionId: string): Promise<void> {
    await this.db.delete(flows).where(eq(flows.sessionId, sessionId));
  }

  /**
   * Method save
   *
   * @description
   * Replaces a flow read at `version`, only from the phase before its new one, as
   * `DrizzleFederatedSignInFlowRepository.save` does.
   *
   * @param {FederatedSignInFlow} flow - The flow in its new phase.
   * @param {number} version - The version it was read at.
   * @returns {Promise<boolean>} Whether the row was replaced.
   */
  public async save(flow: FederatedSignInFlow, version: number): Promise<boolean> {
    const state = flow.snapshot;
    const phase = state.phase;
    if (phase.kind === 'open') throw new Error('An issued flow cannot replace a stored flow.');
    const redeemed = phase.kind === 'complete' && phase.continuation.redeemedAtMs !== null;
    const previous = phase.kind === 'claimed' ? 'open' : redeemed ? 'complete' : 'claimed';
    const receiptHash = phase.kind === 'complete' ? phase.continuation.receiptHash : null;
    const rows = await this.db
      .update(flows)
      .set({
        state,
        receiptHash,
        expiresAt: new Date(flow.retainUntilMs),
        version: sql`${flows.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(flows.id, state.id),
          eq(flows.stateHash, state.stateHash),
          eq(flows.version, version),
          sql`(${flows.state}::jsonb - 'phase'::text) = (${JSON.stringify(state)}::jsonb - 'phase'::text)`,
          sql`${flows.state}::jsonb->'phase'::text->>'kind'::text = ${previous}::text`,
          redeemed ? eq(flows.receiptHash, receiptHash ?? '') : isNull(flows.receiptHash),
          redeemed
            ? sql`${flows.state}::jsonb->'phase'::text->'continuation'::text->>'redeemedAtMs'::text is null`
            : undefined,
          redeemed
            ? sql`(((${flows.state}::jsonb -> 'phase'::text) -> 'continuation'::text) - 'redeemedAtMs'::text) = (${JSON.stringify(phase.continuation)}::jsonb - 'redeemedAtMs'::text)`
            : undefined,
        ),
      )
      .returning({ id: flows.id });
    return rows.length === 1;
  }
  // #endregion
}

/**
 * Function restore
 *
 * @description
 * Restores a stored flow and checks that its columns match its state.
 *
 * @param {typeof flows.$inferSelect | undefined} row - The row, if any.
 * @returns {StoredApprovalFlow | null} The flow, or `null`.
 */
function restore(row: typeof flows.$inferSelect | undefined): StoredApprovalFlow | null {
  if (row === undefined) return null;
  const flow = FederatedSignInFlow.restore(row.state);
  const state = flow.snapshot;
  const receiptHash = state.phase.kind === 'complete' ? state.phase.continuation.receiptHash : null;
  if (
    state.id !== row.id ||
    state.stateHash !== row.stateHash ||
    receiptHash !== row.receiptHash ||
    state.reauthentication?.sessionId !== row.sessionId ||
    state.reauthentication.userId !== row.userId
  ) {
    throw new Error('Stored desktop approval flow indexes do not match its state.');
  }
  return {
    flow,
    version: row.version,
    approval: { codeChallenge: row.codeChallenge, epoch: row.epoch },
  };
}
