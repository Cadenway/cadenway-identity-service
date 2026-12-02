import { Membership } from '../../../../domain/aggregates/membership/membership.aggregate.js';
import type { MembershipState } from '../../../../domain/value-objects/membership/membership-state.value-object.js';
import type { MembershipRepository } from '../../../ports/outbound/persistence/membership/membership-repository.port.js';
import type { DeletedOrganizationsUnitOfWork } from '../../../ports/outbound/transactions/membership/deleted-organizations-unit-of-work.port.js';
import type { MembershipsUnitOfWork } from '../../../ports/outbound/transactions/membership/memberships-unit-of-work.port.js';

/**
 * Class InMemoryMemberships
 *
 * @description
 * A fake `MembershipsUnitOfWork` holding the copy in memory, committed only when the work resolves.
 * Rows keep their insertion order, which stands for `created_at`.
 */
export class InMemoryMemberships implements MembershipsUnitOfWork {
  // #region Properties
  /**
   * Property rows
   *
   * @description
   * Committed memberships by id.
   *
   * @type {Map<string, MembershipState>}
   */
  public rows: Map<string, MembershipState> = new Map<string, MembershipState>();

  /**
   * Property writes
   *
   * @description
   * Inserts and updates committed.
   *
   * @type {number}
   */
  public writes: number = 0;

  /** The organizations deleted for good, with their tombstone. */
  public readonly deletedOrganizations: Set<string> = new Set<string>();
  // #endregion

  // #region Methods
  /**
   * Method run
   *
   * @description
   * Runs the work on a copy of the rows, committed when it resolves.
   *
   * @param {(memberships: MembershipRepository) => Promise<TResult>} work - The unit of work.
   * @returns {Promise<TResult>} What the work resolved with.
   */
  public async run<TResult>(
    work: (memberships: MembershipRepository) => Promise<TResult>,
  ): Promise<TResult> {
    const rows: Map<string, MembershipState> = new Map<string, MembershipState>(this.rows);
    const writes: { count: number } = { count: this.writes };
    const repository: MembershipRepository = {
      lock: (organizationId: string, id: string): Promise<Membership | null> => {
        const state: MembershipState | undefined = rows.get(id);
        return Promise.resolve(
          state?.organizationId === organizationId ? Membership.restore(state) : null,
        );
      },
      insertIfAbsent: (membership: Membership): Promise<boolean> => {
        if (rows.has(membership.snapshot.id)) {
          return Promise.resolve(false);
        }
        rows.set(membership.snapshot.id, membership.snapshot);
        writes.count += 1;
        return Promise.resolve(true);
      },
      update: (membership: Membership): Promise<void> => {
        rows.set(membership.snapshot.id, membership.snapshot);
        writes.count += 1;
        return Promise.resolve();
      },
      isOrganizationDeleted: (organizationId: string): Promise<boolean> =>
        Promise.resolve(this.deletedOrganizations.has(organizationId)),
      findActive: (organizationId: string, userId: string): Promise<Membership | null> => {
        const state: MembershipState | undefined = [...rows.values()].findLast(
          (row: MembershipState) =>
            row.organizationId === organizationId &&
            row.userId === userId &&
            row.removedAt === null,
        );
        return Promise.resolve(state === undefined ? null : Membership.restore(state));
      },
      lockActive: (organizationId: string, userId: string): Promise<Membership | null> => {
        const state: MembershipState | undefined = [...rows.values()].findLast(
          (row: MembershipState) =>
            row.organizationId === organizationId &&
            row.userId === userId &&
            row.removedAt === null,
        );
        return Promise.resolve(state === undefined ? null : Membership.restore(state));
      },
      findOwnedOrganizationIds: (userId: string): Promise<string[]> =>
        Promise.resolve(
          [
            ...new Set(
              [...rows.values()]
                .filter(
                  (row: MembershipState) =>
                    row.userId === userId &&
                    row.role === 'owner' &&
                    row.removedAt === null &&
                    !this.deletedOrganizations.has(row.organizationId),
                )
                .map((row: MembershipState) => row.organizationId),
            ),
          ].sort(),
        ),
      findActiveOfUser: (userId: string): Promise<Membership[]> =>
        Promise.resolve(
          latestActive(rows, (row: MembershipState) => row.userId === userId, 'organizationId'),
        ),
      listActiveOfOrganization: (organizationId: string): Promise<Membership[]> =>
        Promise.resolve(
          latestActive(
            rows,
            (row: MembershipState) => row.organizationId === organizationId,
            'userId',
          ),
        ),
    };
    const result: TResult = await work(repository);
    this.rows = rows;
    this.writes = writes.count;
    return result;
  }
  // #endregion
}

/**
 * Function latestActive
 *
 * @description
 * The active rows a filter keeps, the latest one per key, in the order of the key: what the
 * `distinct on` reads of the repository return.
 *
 * @param {Map<string, MembershipState>} rows - The rows of the transaction.
 * @param {(row: MembershipState) => boolean} keep - Which rows to read.
 * @param {'organizationId' | 'userId'} key - The member a membership is unique by.
 * @returns {Membership[]} The memberships.
 */
function latestActive(
  rows: Map<string, MembershipState>,
  keep: (row: MembershipState) => boolean,
  key: 'organizationId' | 'userId',
): Membership[] {
  const latest: Map<string, MembershipState> = new Map<string, MembershipState>();
  for (const row of rows.values()) {
    if (keep(row) && row.removedAt === null) {
      latest.set(row[key], row);
    }
  }
  return [...latest.values()]
    .sort((left: MembershipState, right: MembershipState) => left[key].localeCompare(right[key]))
    .map((row: MembershipState) => Membership.restore(row));
}

/**
 * A fake `DeletedOrganizationsUnitOfWork` over an `InMemoryMemberships`: the tombstones it holds
 * and the erasure of the committed memberships of an organization.
 */
export class InMemoryDeletedOrganizations implements DeletedOrganizationsUnitOfWork {
  // #region Properties
  // #endregion

  // #region Constructor
  /** Binds the copy whose memberships the erasure deletes. */
  public constructor(
    private readonly memberships: InMemoryMemberships = new InMemoryMemberships(),
  ) {}
  // #endregion

  // #region Methods
  /** Whether the organization has a tombstone. */
  public isDeleted(organizationId: string): Promise<boolean> {
    return Promise.resolve(this.memberships.deletedOrganizations.has(organizationId));
  }

  /** Records the tombstone. */
  public record(organizationId: string): Promise<void> {
    this.memberships.deletedOrganizations.add(organizationId);
    return Promise.resolve();
  }

  /** Deletes at most `limit` committed memberships of the organization. */
  public eraseMemberships(organizationId: string, limit: number): Promise<number> {
    let deleted: number = 0;
    for (const [id, row] of this.memberships.rows) {
      if (deleted < limit && row.organizationId === organizationId) {
        this.memberships.rows.delete(id);
        deleted += 1;
      }
    }
    return Promise.resolve(deleted);
  }
  // #endregion
}
