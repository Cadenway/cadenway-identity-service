import { createHash } from 'node:crypto';

import type { TransactionScope } from '@cadenway/nest-common/database';
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';

import type { SamlLinkRecord } from '../../../../../application/models/federated-sign-in/saml-link-record.model.js';
import type { SocialLinkRecord } from '../../../../../application/models/federated-sign-in/social-link-record.model.js';
import type { FederatedConnection } from '../../../../../domain/value-objects/federated-sign-in/federated-connection.value-object.js';
import type { FederatedIdentity } from '../../../../../domain/value-objects/federated-sign-in/federated-identity.value-object.js';
import type { LinkedFederatedAccount } from '../../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import { federatedAccountLinks } from '../../schemas/federated-sign-in/federated-account-link.schema.js';
import { samlAccountLinks } from '../../schemas/federated-sign-in/saml-account-link.schema.js';

type SamlConnection = Extract<FederatedConnection, { readonly provider: 'saml' }>;
type SocialConnection = Exclude<FederatedConnection, SamlConnection>;

function identityHash(identity: FederatedIdentity): string {
  return createHash('sha256')
    .update(JSON.stringify([identity.provider, identity.issuer, identity.subject]), 'utf8')
    .digest('hex');
}

function socialScope(connection: SocialConnection) {
  return and(
    eq(federatedAccountLinks.provider, connection.provider),
    eq(federatedAccountLinks.issuer, connection.issuer),
  );
}

function samlScope(connection: SamlConnection) {
  return and(
    eq(samlAccountLinks.organizationId, connection.organizationId),
    eq(samlAccountLinks.connectionId, connection.connectionId),
    eq(samlAccountLinks.issuer, connection.issuer),
  );
}

function toSocialLink(
  row: typeof federatedAccountLinks.$inferSelect | undefined,
): LinkedFederatedAccount | null {
  if (row === undefined) return null;
  if (row.provider === 'saml') throw new Error('An unscoped SAML account link cannot be used.');
  return {
    id: row.id,
    userId: row.userId,
    identity: { provider: row.provider, issuer: row.issuer, subject: row.subject },
    status: row.status,
    clientId: row.clientId,
  };
}

function toSocialRecord(row: typeof federatedAccountLinks.$inferSelect): SocialLinkRecord {
  if (row.provider === 'saml') throw new Error('An unscoped SAML account link cannot be used.');
  return {
    id: row.id,
    identity: { provider: row.provider, issuer: row.issuer, subject: row.subject },
    clientId: row.clientId,
    accountLabel: row.accountLabel,
    linkedAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  };
}

function toSamlLink(
  row: typeof samlAccountLinks.$inferSelect | undefined,
): LinkedFederatedAccount | null {
  if (row === undefined) return null;
  return {
    id: row.id,
    userId: row.userId,
    identity: {
      provider: 'saml',
      issuer: row.issuer,
      subject: row.subject,
      organizationId: row.organizationId,
      connectionId: row.connectionId,
    },
    status: row.status,
  };
}

/** Stores provider account links in the owning federated sign-in transaction. */
export class DrizzleFederatedAccountLinkRepository {
  // #region Constructor
  /** Binds the link queries to the current Identity transaction. */
  public constructor(private readonly scope: TransactionScope) {
    if (scope.kind !== 'system' || scope.organizationId !== null) {
      throw new Error('Federated account links require a system transaction.');
    }
  }
  // #endregion

  // #region Methods
  /** Creates a unique provider identity within the verified authority's scope. */
  public async insert(
    userId: string,
    identity: FederatedIdentity,
  ): Promise<LinkedFederatedAccount | null> {
    const { provider, issuer, subject } = identity;
    const digest = identityHash(identity);
    if (provider === 'saml') {
      const { organizationId, connectionId } = identity;
      const [row] = await this.scope.db
        .insert(samlAccountLinks)
        .values({
          userId,
          organizationId,
          connectionId,
          issuer,
          subject,
          identityHash: digest,
          status: 'active',
        })
        .onConflictDoNothing({
          target: [
            samlAccountLinks.organizationId,
            samlAccountLinks.connectionId,
            samlAccountLinks.identityHash,
          ],
        })
        .returning();
      return toSamlLink(row);
    }
    const [row] = await this.scope.db
      .insert(federatedAccountLinks)
      .values({ userId, provider, issuer, subject, identityHash: digest, status: 'active' })
      .onConflictDoNothing({ target: federatedAccountLinks.identityHash })
      .returning();
    return toSocialLink(row);
  }

  /** Locks the exact provider identity, preserving issuer and subject case. */
  public async findByIdentity(identity: FederatedIdentity): Promise<LinkedFederatedAccount | null> {
    return this.selectIdentity(identity, true);
  }

  /**
   * Reads the exact identity without locking its row, so a caller can learn its account and lock
   * that account before the link (the account, then its links).
   */
  public async readByIdentity(identity: FederatedIdentity): Promise<LinkedFederatedAccount | null> {
    return this.selectIdentity(identity, false);
  }

  /** Selects the link of an exact identity in its authority scope, locked when asked. */
  private async selectIdentity(
    identity: FederatedIdentity,
    lock: boolean,
  ): Promise<LinkedFederatedAccount | null> {
    const digest = identityHash(identity);
    if (identity.provider === 'saml') {
      const query = this.scope.db
        .select()
        .from(samlAccountLinks)
        .where(and(samlScope(identity), eq(samlAccountLinks.identityHash, digest)))
        .limit(1);
      const [row] = lock ? await query.for('update') : await query;
      if (row !== undefined && row.subject !== identity.subject) {
        throw new Error('Federated identity digest collision.');
      }
      return toSamlLink(row);
    }
    const query = this.scope.db
      .select()
      .from(federatedAccountLinks)
      .where(and(socialScope(identity), eq(federatedAccountLinks.identityHash, digest)))
      .limit(1);
    const [row] = lock ? await query.for('update') : await query;
    if (row !== undefined && row.subject !== identity.subject) {
      throw new Error('Federated identity digest collision.');
    }
    return toSocialLink(row);
  }

  /** Locks a known account link in the authority scope of the continuation. */
  public async findById(
    userId: string,
    id: string,
    connection: FederatedConnection,
  ): Promise<LinkedFederatedAccount | null> {
    if (connection.provider === 'saml') {
      const [row] = await this.scope.db
        .select()
        .from(samlAccountLinks)
        .where(
          and(
            samlScope(connection),
            eq(samlAccountLinks.userId, userId),
            eq(samlAccountLinks.id, id),
          ),
        )
        .limit(1)
        .for('update');
      return toSamlLink(row);
    }
    const [row] = await this.scope.db
      .select()
      .from(federatedAccountLinks)
      .where(
        and(
          socialScope(connection),
          eq(federatedAccountLinks.userId, userId),
          eq(federatedAccountLinks.id, id),
        ),
      )
      .limit(1)
      .for('update');
    return toSocialLink(row);
  }

  /** Lists the active social links of an account through `federated_account_links_user_id_index`. */
  public async listActiveSocial(userId: string): Promise<readonly SocialLinkRecord[]> {
    const rows = await this.scope.db
      .select()
      .from(federatedAccountLinks)
      .where(
        and(
          eq(federatedAccountLinks.userId, userId),
          eq(federatedAccountLinks.status, 'active'),
          ne(federatedAccountLinks.provider, 'saml'),
        ),
      )
      .orderBy(asc(federatedAccountLinks.createdAt), asc(federatedAccountLinks.id));
    return rows.map(toSocialRecord);
  }

  /** Lists the active SAML links of an account in every organization (system access). */
  public async listActiveSaml(userId: string): Promise<readonly SamlLinkRecord[]> {
    const rows = await this.scope.db
      .select()
      .from(samlAccountLinks)
      .where(and(eq(samlAccountLinks.userId, userId), eq(samlAccountLinks.status, 'active')))
      .orderBy(asc(samlAccountLinks.createdAt), asc(samlAccountLinks.id));
    return rows.map((row) => ({
      id: row.id,
      connection: {
        provider: 'saml',
        issuer: row.issuer,
        organizationId: row.organizationId,
        connectionId: row.connectionId,
      },
    }));
  }

  /**
   * Lists the active SAML links of an account through `saml_account_links_user_id_index`, the one
   * whose SAML sign-in was recorded last first, then the most recently made.
   */
  public async listActiveSamlRecentFirst(userId: string): Promise<readonly SamlLinkRecord[]> {
    const rows = await this.scope.db
      .select()
      .from(samlAccountLinks)
      .where(and(eq(samlAccountLinks.userId, userId), eq(samlAccountLinks.status, 'active')))
      .orderBy(
        sql`${samlAccountLinks.lastUsedAt} desc nulls last`,
        desc(samlAccountLinks.createdAt),
        desc(samlAccountLinks.id),
      );
    return rows.map((row) => ({
      id: row.id,
      connection: {
        provider: 'saml',
        issuer: row.issuer,
        organizationId: row.organizationId,
        connectionId: row.connectionId,
      },
    }));
  }

  /** Records a SAML sign-in through an active link that opened a session or a challenge. */
  public async recordSamlUse(id: string, now: Date): Promise<void> {
    await this.scope.db
      .update(samlAccountLinks)
      .set({ lastUsedAt: now, updatedAt: sql`now()` })
      .where(and(eq(samlAccountLinks.id, id), eq(samlAccountLinks.status, 'active')));
  }

  /** Locks the active link of this exact social identity and returns its account, if any. */
  public async activeOwner(identity: SocialLinkRecord['identity']): Promise<string | null> {
    const [row] = await this.scope.db
      .select({ userId: federatedAccountLinks.userId, subject: federatedAccountLinks.subject })
      .from(federatedAccountLinks)
      .where(
        and(
          socialScope(identity),
          eq(federatedAccountLinks.identityHash, identityHash(identity)),
          eq(federatedAccountLinks.status, 'active'),
        ),
      )
      .limit(1)
      .for('update');
    if (row !== undefined && row.subject !== identity.subject) {
      throw new Error('Federated identity digest collision.');
    }
    return row?.userId ?? null;
  }

  /**
   * Links a social identity to an account with its display label. An identity keeps one row: a
   * revoked row of the same identity, whichever account it belonged to, is reactivated for this
   * account with a new link id, so a challenge or receipt bound to the removed link never applies
   * to the new one, and `linkedAt` restarts. `null` when an active link already holds the identity.
   * The caller holds the account lock and has checked that the account has no active link of the
   * provider, which the partial unique index enforces. The link records the application
   * `clientId` it was made through, a reactivated row included.
   */
  public async insertSocial(
    userId: string,
    identity: SocialLinkRecord['identity'],
    clientId: string | null,
    accountLabel: string | null,
  ): Promise<SocialLinkRecord | null> {
    const { provider, issuer, subject } = identity;
    const [row] = await this.scope.db
      .insert(federatedAccountLinks)
      .values({
        userId,
        provider,
        issuer,
        subject,
        identityHash: identityHash(identity),
        status: 'active',
        accountLabel,
        clientId,
      })
      .onConflictDoUpdate({
        target: federatedAccountLinks.identityHash,
        set: {
          id: sql`uuidv7()`,
          userId,
          status: 'active',
          accountLabel,
          clientId,
          lastUsedAt: null,
          createdAt: sql`now()`,
          updatedAt: sql`now()`,
        },
        setWhere: and(
          eq(federatedAccountLinks.status, 'revoked'),
          eq(federatedAccountLinks.provider, provider),
          eq(federatedAccountLinks.issuer, issuer),
          eq(federatedAccountLinks.subject, subject),
        ),
      })
      .returning();
    return row === undefined ? null : toSocialRecord(row);
  }

  /**
   * Records a sign-in through an active social link and sets its label as the callback captured it,
   * `null` included; `undefined` (a receipt of the previous release) keeps the stored label.
   */
  public async recordUse(
    id: string,
    accountLabel: string | null | undefined,
    now: Date,
  ): Promise<void> {
    await this.scope.db
      .update(federatedAccountLinks)
      .set({
        lastUsedAt: now,
        ...(accountLabel === undefined ? {} : { accountLabel }),
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(federatedAccountLinks.id, id),
          eq(federatedAccountLinks.status, 'active'),
          ne(federatedAccountLinks.provider, 'saml'),
        ),
      );
  }

  /** Revokes a known binding without reassigning its provider identity. */
  public async revoke(
    userId: string,
    id: string,
    connection: FederatedConnection,
  ): Promise<boolean> {
    if (connection.provider === 'saml') {
      const rows = await this.scope.db
        .update(samlAccountLinks)
        .set({ status: 'revoked', updatedAt: sql`now()` })
        .where(
          and(
            samlScope(connection),
            eq(samlAccountLinks.userId, userId),
            eq(samlAccountLinks.id, id),
            eq(samlAccountLinks.status, 'active'),
          ),
        )
        .returning({ id: samlAccountLinks.id });
      return rows.length === 1;
    }
    const rows = await this.scope.db
      .update(federatedAccountLinks)
      .set({ status: 'revoked', updatedAt: sql`now()` })
      .where(
        and(
          socialScope(connection),
          eq(federatedAccountLinks.userId, userId),
          eq(federatedAccountLinks.id, id),
          eq(federatedAccountLinks.status, 'active'),
        ),
      )
      .returning({ id: federatedAccountLinks.id });
    return rows.length === 1;
  }
  // #endregion
}
