import { beforeEach, describe, expect, it } from 'vitest';

import { ApplyOrganizationDeleted } from '../apply-organization-deleted/apply-organization-deleted.use-case.js';
import { ClearDeletingOrganizationSessions } from '../clear-deleting-organization-sessions/clear-deleting-organization-sessions.use-case.js';
import {
  FakeOrganizationContexts,
  InMemoryOrganizationDeletions,
} from '../organization-deletions.fixture.js';
import { EraseDeletedOrganization } from './erase-deleted-organization.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const ERASED_AT = new Date('2027-01-01T10:05:00Z');

/** A fake table of rows of one organization, deleted by batches, that can fail once. */
class FakeRows {
  // #region Properties
  /** Batches run so far. */
  public batches: number = 0;

  /** Whether the next batch fails. */
  public failNext: boolean = false;
  // #endregion

  // #region Constructor
  /** Starts with that many rows. */
  public constructor(public rows: number) {}
  // #endregion

  // #region Methods
  /** Deletes a batch, or fails once when asked to. */
  public eraseBatch(_organizationId: string, limit: number): Promise<number> {
    this.batches += 1;
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('database unavailable'));
    }
    const deleted = Math.min(limit, this.rows);
    this.rows -= deleted;
    return Promise.resolve(deleted);
  }
  // #endregion
}

describe('EraseDeletedOrganization', () => {
  let store: InMemoryOrganizationDeletions;
  let sessions: number;
  let tokens: FakeRows;
  let memberships: FakeRows;
  let erase: EraseDeletedOrganization;
  const signal = new AbortController().signal;

  beforeEach(() => {
    store = new InMemoryOrganizationDeletions();
    sessions = 3;
    tokens = new FakeRows(1_200);
    memberships = new FakeRows(40);
    erase = new EraseDeletedOrganization(
      store,
      new ClearDeletingOrganizationSessions({
        clearBatch: (_organizationId: string, limit: number): Promise<number> => {
          const cleared = Math.min(limit, sessions);
          sessions -= cleared;
          return Promise.resolve(cleared);
        },
      }),
      [tokens, memberships],
      { now: () => ERASED_AT },
      new FakeOrganizationContexts(store),
    );
  });

  async function deleteAtelierNord(): Promise<void> {
    store.organizationId = ATELIER_NORD;
    await new ApplyOrganizationDeleted(
      store,
      { record: () => Promise.resolve() },
      { now: (): Date => new Date('2027-01-01T10:00:00Z') },
    ).execute({
      organizationId: ATELIER_NORD,
      deletionSequence: 3,
      deletedAt: new Date('2027-01-01T10:00:00Z'),
    });
    store.organizationId = null;
  }

  it('leaves an organization that is not deleted for good alone', async () => {
    await expect(erase.execute({ organizationId: ATELIER_NORD }, signal)).resolves.toBe(false);
    expect(tokens.batches).toBe(0);
    expect(sessions).toBe(3);
  });

  it('clears the sessions, erases every kind of data in batches, then records the erasure', async () => {
    await deleteAtelierNord();

    await expect(erase.execute({ organizationId: ATELIER_NORD }, signal)).resolves.toBe(true);

    expect(sessions).toBe(0);
    expect(tokens.rows).toBe(0);
    expect(tokens.batches).toBe(4);
    expect(memberships.rows).toBe(0);
    expect(store.states.get(ATELIER_NORD)?.erasedAt).toEqual(ERASED_AT);
  });

  it('resumes after a failed batch with the rows left, and erases once', async () => {
    await deleteAtelierNord();
    memberships.failNext = true;

    await expect(erase.execute({ organizationId: ATELIER_NORD }, signal)).rejects.toThrow(
      'database unavailable',
    );
    expect(tokens.rows).toBe(0);
    expect(memberships.rows).toBe(40);
    expect(store.states.get(ATELIER_NORD)?.erasedAt).toBeNull();

    await expect(erase.execute({ organizationId: ATELIER_NORD }, signal)).resolves.toBe(true);
    expect(memberships.rows).toBe(0);
    const batches = tokens.batches;
    await expect(erase.execute({ organizationId: ATELIER_NORD }, signal)).resolves.toBe(false);
    expect(tokens.batches).toBe(batches);
  });

  it('stops between batches once aborted', async () => {
    await deleteAtelierNord();
    const aborted = new AbortController();
    aborted.abort();

    await expect(erase.execute({ organizationId: ATELIER_NORD }, aborted.signal)).rejects.toThrow();
    expect(tokens.rows).toBe(1_200);
  });
});
