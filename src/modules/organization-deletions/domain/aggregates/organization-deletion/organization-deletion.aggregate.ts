import { InvalidOrganizationDeletionError } from '../../errors/organization-deletion/invalid-organization-deletion.error.js';
import type { OrganizationDeletionState } from '../../value-objects/organization-deletion/organization-deletion-state.value-object.js';

/**
 * The deletion of an organization as this service follows it. Rules, from "Ordering of the
 * deletion events" of `asyncapi/organization-service.yaml` (contract 0.56.0):
 *
 * - a scheduling or a cancellation changes the state only when its `deletionSequence` is greater
 *   than the highest applied, which it then becomes; an older one changes nothing (a cancellation
 *   of a deletion arriving after the scheduling of a newer one, a scheduling arriving after its
 *   own cancellation);
 * - the final deletion is final and wins whatever was applied before: it keeps a tombstone
 *   (`deletedAt`), and every later transition of the organization changes nothing;
 * - the data of an organization is erased only once it is deleted for good, and erased once;
 * - an erasure that did not finish is enqueued again an hour after the deletion, then after a
 *   delay that doubles with each attempt, up to a day, so one that keeps failing does not hold back
 *   the others (decision of the review of Cadenway/cadenway-identity-service#50).
 *
 * The version of the organization the events carry never orders them. A change returns a new
 * aggregate; a transition that changes nothing returns this one.
 */
export class OrganizationDeletion {
  // #region Properties
  /** Delay before the first check that the erasure finished, in milliseconds. */
  public static readonly FIRST_ERASURE_CHECK_MS: number = 60 * 60_000;

  /** Longest delay between two attempts of an unfinished erasure, in milliseconds. */
  public static readonly LONGEST_ERASURE_RETRY_MS: number = 24 * 60 * 60_000;

  /** The state; a change returns a new aggregate. */
  private readonly state: OrganizationDeletionState;

  /** The state to store. */
  public get snapshot(): OrganizationDeletionState {
    return this.state;
  }

  /** Whether the organization is deleted for good: its tombstone is kept. */
  public get isDeleted(): boolean {
    return this.state.deletedAt !== null;
  }
  // #endregion

  // #region Constructor
  /** Keeps a checked state. */
  private constructor(state: OrganizationDeletionState) {
    this.state = state;
  }
  // #endregion

  // #region Methods
  /** The state of an organization no transition of which was applied yet. */
  public static start(organizationId: string): OrganizationDeletion {
    return new OrganizationDeletion({
      organizationId,
      status: 'none',
      deletionSequence: 0,
      deletedAt: null,
      erasedAt: null,
      erasureAttempts: 0,
      nextErasureAt: null,
    });
  }

  /**
   * Rebuilds a stored state.
   *
   * @throws {InvalidOrganizationDeletionError} When the sequence is not a non-negative integer, a
   * transition is recorded without one, the status and the tombstone disagree, or an erasure is
   * recorded before the deletion.
   */
  public static restore(state: OrganizationDeletionState): OrganizationDeletion {
    if (!Number.isSafeInteger(state.deletionSequence) || state.deletionSequence < 0) {
      throw new InvalidOrganizationDeletionError('the sequence is a non-negative integer');
    }
    if (
      (state.status === 'scheduled' || state.status === 'cancelled') &&
      state.deletionSequence < 1
    ) {
      throw new InvalidOrganizationDeletionError('a scheduling or a cancellation has a sequence');
    }
    if ((state.status === 'deleted') !== (state.deletedAt !== null)) {
      throw new InvalidOrganizationDeletionError('only a deleted organization has a tombstone');
    }
    if (state.erasedAt !== null && state.deletedAt === null) {
      throw new InvalidOrganizationDeletionError('only a deleted organization is erased');
    }
    if (!Number.isSafeInteger(state.erasureAttempts) || state.erasureAttempts < 0) {
      throw new InvalidOrganizationDeletionError('the erasure attempts are a non-negative integer');
    }
    return new OrganizationDeletion(state);
  }

  /**
   * Applies `organization.deletion-scheduled.v1` by its sequence.
   *
   * @throws {InvalidOrganizationDeletionError} When the sequence is not a positive integer.
   */
  public applyScheduled(deletionSequence: number): OrganizationDeletion {
    return this.applyTransition('scheduled', deletionSequence);
  }

  /**
   * Applies `organization.deletion-cancelled.v1` by its sequence.
   *
   * @throws {InvalidOrganizationDeletionError} When the sequence is not a positive integer.
   */
  public applyCancelled(deletionSequence: number): OrganizationDeletion {
    return this.applyTransition('cancelled', deletionSequence);
  }

  /**
   * Applies the final deletion, from `organization.deleted.v1` or from the tombstone the export
   * of organization-service lists (which carries no sequence: `null`). The first one wins; a
   * second changes nothing. The recovery checks the erasure an hour after `now`.
   *
   * @throws {InvalidOrganizationDeletionError} When the sequence is not a positive integer.
   */
  public applyDeleted(
    deletionSequence: number | null,
    deletedAt: Date,
    now: Date,
  ): OrganizationDeletion {
    if (this.isDeleted) {
      return this;
    }
    if (deletionSequence !== null) {
      OrganizationDeletion.checkSequence(deletionSequence);
    }
    return new OrganizationDeletion({
      ...this.state,
      status: 'deleted',
      deletionSequence: Math.max(this.state.deletionSequence, deletionSequence ?? 0),
      deletedAt,
      nextErasureAt: new Date(now.getTime() + OrganizationDeletion.FIRST_ERASURE_CHECK_MS),
    });
  }

  /** Whether the recovery should enqueue the unfinished erasure again at `now`. */
  public isErasureDueAt(now: Date): boolean {
    return (
      this.isDeleted &&
      this.state.erasedAt === null &&
      this.state.nextErasureAt !== null &&
      this.state.nextErasureAt.getTime() <= now.getTime()
    );
  }

  /**
   * Records one more attempt of the unfinished erasure at `now` and the next check: two hours
   * after the first attempt, then twice as long after each, up to a day.
   *
   * @throws {InvalidOrganizationDeletionError} When the organization is not deleted for good, or
   * already erased.
   */
  public retryErasure(now: Date): OrganizationDeletion {
    if (!this.isDeleted || this.state.erasedAt !== null) {
      throw new InvalidOrganizationDeletionError('only an unfinished erasure is retried');
    }
    const erasureAttempts = this.state.erasureAttempts + 1;
    const delay = Math.min(
      OrganizationDeletion.FIRST_ERASURE_CHECK_MS * 2 ** Math.min(erasureAttempts, 16),
      OrganizationDeletion.LONGEST_ERASURE_RETRY_MS,
    );
    return new OrganizationDeletion({
      ...this.state,
      erasureAttempts,
      nextErasureAt: new Date(now.getTime() + delay),
    });
  }

  /**
   * Records that the data of the deleted organization is erased; a second record changes
   * nothing.
   *
   * @throws {InvalidOrganizationDeletionError} When the organization is not deleted for good.
   */
  public markErased(now: Date): OrganizationDeletion {
    if (!this.isDeleted) {
      throw new InvalidOrganizationDeletionError('only a deleted organization is erased');
    }
    if (this.state.erasedAt !== null) {
      return this;
    }
    return new OrganizationDeletion({ ...this.state, erasedAt: now, nextErasureAt: null });
  }

  /** Applies a scheduling or a cancellation newer than the highest sequence applied. */
  private applyTransition(
    status: 'scheduled' | 'cancelled',
    deletionSequence: number,
  ): OrganizationDeletion {
    OrganizationDeletion.checkSequence(deletionSequence);
    if (this.isDeleted || deletionSequence <= this.state.deletionSequence) {
      return this;
    }
    return new OrganizationDeletion({ ...this.state, status, deletionSequence });
  }

  /** Refuses a sequence that is not a positive integer. */
  private static checkSequence(deletionSequence: number): void {
    if (!Number.isSafeInteger(deletionSequence) || deletionSequence < 1) {
      throw new InvalidOrganizationDeletionError('the sequence of a transition is positive');
    }
  }
  // #endregion
}
