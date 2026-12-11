import type { TransactionScope } from '@cadenway/nest-common/database';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { FederatedSignInFlow } from '../../../../../domain/aggregates/federated-sign-in/federated-sign-in-flow.aggregate.js';
import { federatedSignInFlows } from '../../schemas/federated-sign-in/federated-sign-in-flow.schema.js';

/** A locked flow, its version and the display label its sign-in callback captured, if any. */
interface StoredFlow {
  // #region Properties
  /** The restored flow. */
  readonly flow: FederatedSignInFlow;

  /** The version its next save must match. */
  readonly version: number;

  /**
   * The label a social sign-in callback of this release captured (`null`: the provider gave none),
   * or `undefined` when none was captured, as on a receipt of the previous release.
   */
  readonly accountLabel: string | null | undefined;

  /**
   * The application (OAuth client id) that verified the identity a link callback recorded, or
   * `null`: another outcome, a sign-in flow, or a receipt of the previous release.
   */
  readonly clientId: string | null;

  /** Language recorded when the browser accepted the terms for social sign-up. */
  readonly signupLanguage?: string;
  // #endregion
}

/** Persists browser-bound sign-in state inside an owning system transaction. */
export class DrizzleFederatedSignInFlowRepository {
  // #region Constructor
  /** Binds every operation to the transaction that also performs the sign-in decision. */
  public constructor(private readonly scope: TransactionScope) {
    if (scope.kind !== 'system' || scope.organizationId !== null) {
      throw new Error('Federated sign-in requires a system transaction.');
    }
  }
  // #endregion

  // #region Methods
  /** Inserts a fresh flow. Its caller supplies an opaque UUID and hashed browser credentials. */
  public async insert(flow: FederatedSignInFlow, signupLanguage?: string): Promise<void> {
    const state = flow.snapshot;
    if (state.phase.kind !== 'open')
      throw new Error('Only an open federated flow can be inserted.');
    await this.scope.db.insert(federatedSignInFlows).values({
      id: state.id,
      stateHash: state.stateHash,
      state,
      expiresAt: new Date(state.expiresAtMs),
      signupLanguage: signupLanguage ?? null,
    });
  }

  /** Locks a flow selected by the callback state digest. */
  public async findByStateHash(stateHash: string): Promise<StoredFlow | null> {
    const rows = await this.scope.db
      .select()
      .from(federatedSignInFlows)
      .where(eq(federatedSignInFlows.stateHash, stateHash))
      .limit(1)
      .for('update');
    return this.restore(rows[0]);
  }

  /** Locks a flow selected by the single-use continuation digest. */
  public async findByReceiptHash(receiptHash: string): Promise<StoredFlow | null> {
    const rows = await this.scope.db
      .select()
      .from(federatedSignInFlows)
      .where(eq(federatedSignInFlows.receiptHash, receiptHash))
      .limit(1)
      .for('update');
    return this.restore(rows[0]);
  }

  /**
   * Locks a flow of intent `link` selected by its receipt digest. A sign-in flow is never selected,
   * so the link finish takes no lock a sign-in finish could wait on.
   */
  public async findLinkByReceiptHash(receiptHash: string): Promise<StoredFlow | null> {
    const rows = await this.scope.db
      .select()
      .from(federatedSignInFlows)
      .where(
        and(
          eq(federatedSignInFlows.receiptHash, receiptHash),
          sql`jsonb_exists(${federatedSignInFlows.state}, 'link')`,
        ),
      )
      .limit(1)
      .for('update');
    return this.restore(rows[0]);
  }

  /**
   * Locks a re-authentication flow selected by its receipt digest. A sign-in or link flow is never
   * selected, so this finish takes no lock another finish could wait on.
   */
  public async findReauthenticationByReceiptHash(receiptHash: string): Promise<StoredFlow | null> {
    const rows = await this.scope.db
      .select()
      .from(federatedSignInFlows)
      .where(
        and(
          eq(federatedSignInFlows.receiptHash, receiptHash),
          sql`jsonb_exists(${federatedSignInFlows.state}, 'reauthentication')`,
        ),
      )
      .limit(1)
      .for('update');
    return this.restore(rows[0]);
  }

  /**
   * Inserts the open flow of a re-authentication start with its `attemptSequence`, or `null` for a
   * start without one.
   */
  public async insertReauthentication(
    flow: FederatedSignInFlow,
    attemptSequence: number | null,
  ): Promise<void> {
    const state = flow.snapshot;
    if (state.phase.kind !== 'open' || state.reauthentication === undefined) {
      throw new Error('Only an open re-authentication flow can be inserted here.');
    }
    await this.scope.db.insert(federatedSignInFlows).values({
      id: state.id,
      stateHash: state.stateHash,
      state,
      expiresAt: new Date(state.expiresAtMs),
      reauthenticationAttemptSequence: attemptSequence,
    });
  }

  /**
   * The highest `attemptSequence` of the re-authentication flows of the session whose row is kept
   * past `now` (`expires_at`, the end of the flow or of its receipt), or `null`. Locks every
   * re-authentication flow of the session, through
   * `federated_sign_in_flows_reauthentication_session_index`. The caller holds the locks of the
   * account and the session, which every start of the session takes first.
   */
  public async newestReauthenticationAttemptSequence(
    sessionId: string,
    now: Date,
  ): Promise<number | null> {
    // Every flow of the session is locked, expired or not, before its expiry is compared: a
    // callback that extends a flow past `now` commits first, and its new expiry is the one read.
    const rows = await this.scope.db
      .select({
        attemptSequence: federatedSignInFlows.reauthenticationAttemptSequence,
        expiresAt: federatedSignInFlows.expiresAt,
      })
      .from(federatedSignInFlows)
      .where(
        and(
          sql`jsonb_exists(${federatedSignInFlows.state}, 'reauthentication')`,
          sql`(${federatedSignInFlows.state} -> 'reauthentication' ->> 'sessionId') = ${sessionId}`,
        ),
      )
      .for('update');
    let newest: number | null = null;
    for (const { attemptSequence, expiresAt } of rows) {
      if (attemptSequence === null || expiresAt.getTime() <= now.getTime()) continue;
      newest = newest === null ? attemptSequence : Math.max(newest, attemptSequence);
    }
    return newest;
  }

  /** Locks a re-authentication flow by its id; whether it is still kept. */
  public async lockReauthentication(id: string): Promise<boolean> {
    const rows = await this.scope.db
      .select({ id: federatedSignInFlows.id })
      .from(federatedSignInFlows)
      .where(
        and(
          eq(federatedSignInFlows.id, id),
          sql`jsonb_exists(${federatedSignInFlows.state}, 'reauthentication')`,
        ),
      )
      .for('update');
    return rows.length > 0;
  }

  /**
   * Deletes the re-authentication flows of a session, through
   * `federated_sign_in_flows_reauthentication_session_index`, waiting for a callback or finish that
   * holds one of them.
   */
  public async deleteReauthenticationFlows(sessionId: string): Promise<void> {
    await this.scope.db
      .delete(federatedSignInFlows)
      .where(
        and(
          sql`jsonb_exists(${federatedSignInFlows.state}, 'reauthentication')`,
          sql`(${federatedSignInFlows.state} -> 'reauthentication' ->> 'sessionId') = ${sessionId}`,
        ),
      );
  }

  /**
   * Advances one phase with compare-and-swap, leaving competing attempts unable to overwrite it.
   * A given `accountLabel` or `clientId` is written beside the state, never in it: the previous
   * release restores and compares the state whole.
   */
  public async save(
    flow: FederatedSignInFlow,
    version: number,
    accountLabel?: string | null,
    clientId?: string,
  ): Promise<boolean> {
    const state = flow.snapshot;
    const phase = state.phase;
    if (phase.kind === 'open') throw new Error('An issued flow cannot replace a stored flow.');
    const redeemed = phase.kind === 'complete' && phase.continuation.redeemedAtMs !== null;
    const previous = phase.kind === 'claimed' ? 'open' : redeemed ? 'complete' : 'claimed';
    const receiptHash = phase.kind === 'complete' ? phase.continuation.receiptHash : null;
    const rows = await this.scope.db
      .update(federatedSignInFlows)
      .set({
        state,
        receiptHash,
        expiresAt: new Date(flow.retainUntilMs),
        ...(accountLabel === undefined ? {} : { accountLabel, accountLabelCaptured: true }),
        ...(clientId === undefined ? {} : { clientId }),
        version: sql`${federatedSignInFlows.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(federatedSignInFlows.id, state.id),
          eq(federatedSignInFlows.stateHash, state.stateHash),
          eq(federatedSignInFlows.version, version),
          sql`(${federatedSignInFlows.state}::jsonb - 'phase'::text) = (${JSON.stringify(state)}::jsonb - 'phase'::text)`,
          sql`${federatedSignInFlows.state}::jsonb->'phase'::text->>'kind'::text = ${previous}::text`,
          redeemed
            ? eq(federatedSignInFlows.receiptHash, receiptHash ?? '')
            : isNull(federatedSignInFlows.receiptHash),
          redeemed
            ? sql`${federatedSignInFlows.state}::jsonb->'phase'::text->'continuation'::text->>'redeemedAtMs'::text is null`
            : undefined,
          redeemed
            ? sql`(((${federatedSignInFlows.state}::jsonb -> 'phase'::text) -> 'continuation'::text) - 'redeemedAtMs'::text) = (${JSON.stringify(phase.continuation)}::jsonb - 'redeemedAtMs'::text)`
            : undefined,
        ),
      )
      .returning({ id: federatedSignInFlows.id });
    return rows.length === 1;
  }

  /** Restores only internally consistent indexed state. */
  private restore(row: typeof federatedSignInFlows.$inferSelect | undefined): StoredFlow | null {
    if (row === undefined) return null;
    const flow = FederatedSignInFlow.restore(row.state);
    const state = flow.snapshot;
    const receiptHash =
      state.phase.kind === 'complete' ? state.phase.continuation.receiptHash : null;
    if (
      state.id !== row.id ||
      state.stateHash !== row.stateHash ||
      receiptHash !== row.receiptHash
    ) {
      throw new Error('Stored federated flow indexes do not match its state.');
    }
    return {
      flow,
      version: row.version,
      accountLabel: row.accountLabelCaptured ? row.accountLabel : undefined,
      clientId: row.clientId,
      ...(row.signupLanguage === null ? {} : { signupLanguage: row.signupLanguage }),
    };
  }
  // #endregion
}
