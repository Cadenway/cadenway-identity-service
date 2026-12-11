import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { eq, sql } from 'drizzle-orm';

import type { RevocationGenerationRepository } from '../../../../../application/ports/outbound/persistence/session/revocation-generation-repository.port.js';
import generations from '../../schemas/session/session-revocation-generation.schema.js';

/**
 * Class DrizzleRevocationGenerationRepository
 *
 * @description
 * `RevocationGenerationRepository` on `session_revocation_generations`, keyed by the account. Every
 * statement is an upsert that takes the lock of the row, so an account without a row yet is locked
 * as surely as one with a row: a transaction that would read no row could otherwise miss a
 * revocation that inserts it concurrently.
 */
export class DrizzleRevocationGenerationRepository implements RevocationGenerationRepository {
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
   * Method lock
   *
   * @description
   * Inserts the row at `0` or, when it exists, updates it to itself, which takes its row lock either
   * way, and returns the generation.
   *
   * @param {string} userId - The account.
   * @returns {Promise<number>} The current generation.
   */
  public async lock(userId: string): Promise<number> {
    const rows: { generation: number }[] = await this.db
      .insert(generations)
      .values({ userId })
      .onConflictDoUpdate({
        target: generations.userId,
        set: { generation: sql`${generations.generation}` },
      })
      .returning({ generation: generations.generation });
    return this.generationOf(rows);
  }

  /**
   * Method advance
   *
   * @description
   * Inserts the row at `1` or moves it to the next generation.
   *
   * @param {string} userId - The account.
   * @returns {Promise<number>} The new generation.
   */
  public async advance(userId: string): Promise<number> {
    const rows: { generation: number }[] = await this.db
      .insert(generations)
      .values({ userId, generation: 1 })
      .onConflictDoUpdate({
        target: generations.userId,
        set: { generation: sql`${generations.generation} + 1`, updatedAt: sql`now()` },
      })
      .returning({ generation: generations.generation });
    return this.generationOf(rows);
  }

  /**
   * Method eraseOfUser
   *
   * @description
   * Deletes the row of the account.
   *
   * @param {string} userId - The account.
   * @returns {Promise<void>} Resolves once deleted.
   */
  public async eraseOfUser(userId: string): Promise<void> {
    await this.db.delete(generations).where(eq(generations.userId, userId));
  }

  /**
   * Method generationOf
   *
   * @description
   * The generation an upsert returned, which is always one row.
   *
   * @param {{ generation: number }[]} rows - The returned rows.
   * @returns {number} The generation.
   * @throws {Error} When the statement returned no row.
   */
  private generationOf(rows: { generation: number }[]): number {
    const [row] = rows;
    if (row === undefined) {
      throw new Error('The upsert of a revocation generation returns its row.');
    }
    return row.generation;
  }
  // #endregion
}
