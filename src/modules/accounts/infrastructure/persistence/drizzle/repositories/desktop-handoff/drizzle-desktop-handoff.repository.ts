import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, gt, lte, sql } from 'drizzle-orm';

import type { ApprovalLookup } from '../../../../../application/models/desktop-handoff/approval-lookup.model.js';
import type { DesktopHandoffApproval } from '../../../../../application/models/desktop-handoff/desktop-handoff-approval.model.js';
import type { DesktopHandoffCode } from '../../../../../application/models/desktop-handoff/desktop-handoff-code.model.js';
import type { DesktopHandoffRepository } from '../../../../../application/ports/outbound/persistence/desktop-handoff/desktop-handoff-repository.port.js';
import approvals from '../../schemas/desktop-handoff/desktop-handoff-approval.schema.js';
import codes from '../../schemas/desktop-handoff/desktop-handoff-code.schema.js';

/**
 * Class DrizzleDesktopHandoffRepository
 *
 * @description
 * `DesktopHandoffRepository` on `desktop_handoff_approvals` and `desktop_handoff_codes`. Taking an
 * approval or a code is one `DELETE … RETURNING`, so two transactions never both take the same
 * row: the second waits for the first and then finds none.
 */
export class DrizzleDesktopHandoffRepository implements DesktopHandoffRepository {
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
   * Method replaceApproval
   *
   * @description
   * Deletes the approvals of the session and the expired ones of the account, then inserts the new
   * one, whose id PostgreSQL assigns.
   *
   * @param {Omit<DesktopHandoffApproval, 'id'>} approval - The new approval.
   * @param {Date} now - The time of the confirmation.
   * @returns {Promise<string>} Its id.
   */
  public async replaceApproval(
    approval: Omit<DesktopHandoffApproval, 'id'>,
    now: Date,
  ): Promise<string> {
    await this.db.delete(approvals).where(eq(approvals.sessionId, approval.sessionId));
    await this.db
      .delete(approvals)
      .where(and(eq(approvals.userId, approval.userId), lte(approvals.expiresAt, now)));
    const [row] = await this.db
      .insert(approvals)
      .values({
        userId: approval.userId,
        sessionId: approval.sessionId,
        codeChallenge: approval.codeChallenge,
        revocationGeneration: approval.revocationGeneration,
        epoch: approval.epoch,
        expiresAt: approval.expiresAt,
      })
      .returning({ id: approvals.id });
    if (row === undefined) {
      throw new Error('The insert of a desktop handoff approval returns its id.');
    }
    return row.id;
  }

  /**
   * Method takeApproval
   *
   * @description
   * Deletes the approval when it matches the whole lookup.
   *
   * @param {ApprovalLookup} lookup - The approval and what it must match.
   * @returns {Promise<boolean>} Whether one was deleted.
   */
  public async takeApproval(lookup: ApprovalLookup): Promise<boolean> {
    const rows: { id: string }[] = await this.db
      .delete(approvals)
      .where(
        and(
          eq(approvals.id, lookup.id),
          eq(approvals.userId, lookup.userId),
          eq(approvals.sessionId, lookup.sessionId),
          eq(approvals.codeChallenge, lookup.codeChallenge),
          eq(approvals.revocationGeneration, lookup.revocationGeneration),
          eq(approvals.epoch, lookup.epoch),
          gt(approvals.expiresAt, lookup.now),
        ),
      )
      .returning({ id: approvals.id });
    return rows.length > 0;
  }

  /**
   * Method storeCode
   *
   * @description
   * Deletes the expired codes of the account, then inserts the code.
   *
   * @param {DesktopHandoffCode} code - The code, by its hash.
   * @param {Date} now - The time of the issue.
   * @returns {Promise<void>} Resolves once stored.
   */
  public async storeCode(code: DesktopHandoffCode, now: Date): Promise<void> {
    await this.db
      .delete(codes)
      .where(and(eq(codes.userId, code.userId), lte(codes.expiresAt, now)));
    await this.db.insert(codes).values({
      codeHash: code.codeHash,
      userId: code.userId,
      sessionId: code.sessionId,
      codeChallenge: code.codeChallenge,
      revocationGeneration: code.revocationGeneration,
      epoch: code.epoch,
      expiresAt: code.expiresAt,
    });
  }

  /**
   * Method takeCode
   *
   * @description
   * Deletes the code of this hash and returns it.
   *
   * @param {string} codeHash - The SHA-256 of the code, hexadecimal.
   * @returns {Promise<DesktopHandoffCode | null>} The code, or `null`.
   */
  public async takeCode(codeHash: string): Promise<DesktopHandoffCode | null> {
    const [row] = await this.db.delete(codes).where(eq(codes.codeHash, codeHash)).returning({
      codeHash: codes.codeHash,
      userId: codes.userId,
      sessionId: codes.sessionId,
      codeChallenge: codes.codeChallenge,
      revocationGeneration: codes.revocationGeneration,
      epoch: codes.epoch,
      expiresAt: codes.expiresAt,
    });
    return row ?? null;
  }

  /**
   * Method databaseTime
   *
   * @description
   * Reads `clock_timestamp()`, the time of the database clock at the statement.
   *
   * @returns {Promise<Date>} The time.
   */
  public async databaseTime(): Promise<Date> {
    const result = await this.db.execute<{ now: string | Date }>(
      sql`select clock_timestamp() as now`,
    );
    const now: string | Date | undefined = result.rows[0]?.now;
    if (now === undefined) {
      throw new Error('The database did not return its clock.');
    }
    return new Date(now);
  }
  // #endregion
}
