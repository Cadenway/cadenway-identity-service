import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import { StatusMessageClearsAtPassedError } from '../../errors/status-message/status-message-clears-at-passed.error.js';
import type { StatusMessageChange } from '../../value-objects/status-message/status-message-change.value-object.js';
import type { StatusMessage } from '../../value-objects/status-message/status-message.value-object.js';
import type { AccountStatusMessageState } from './account-status-message-state.aggregate.js';

/**
 * The personal status message of an account (Compte › Profil, "Message de statut"; routes
 * `/internal/v1/users/{userId}/status-message` and event `user.status-message-changed.v1`). Rules:
 *
 * - the message belongs to the account, never to an organization;
 * - expiry is computed: a stored message whose `clearsAt` is at or before now does not exist, and
 *   nothing happens at that instant (no job, no event);
 * - a save names the whole message and replaces the current one; its `clearsAt`, when set, must be
 *   later than now (`status-message.clears-at-passed`);
 * - a save equal to the current message (same pictogram, trimmed text and `clearsAt` instant), and a
 *   clearing without a current message, change nothing;
 * - each actual change takes the next generation, the `version` of its event, starting at 1. The
 *   generation is apart from the account version, which a status message never moves: the profile
 *   form saves the profile with `If-Match` beside it.
 */
export class AccountStatusMessage {
  // #region Properties
  /** Account that owns the message. */
  public get userId(): string {
    return this.state.userId;
  }

  /** The stored message, which may have expired since, or `null`. */
  public get stored(): StatusMessage | null {
    return this.state.message;
  }

  /** Count of the actual changes of the message, 0 before the first one. */
  public get generation(): number {
    return this.state.generation;
  }
  // #endregion

  // #region Constructor
  /** Keeps a state checked by `restore`. */
  private constructor(private readonly state: AccountStatusMessageState) {}
  // #endregion

  // #region Methods
  /**
   * Rebuilds the stored status message of an account.
   *
   * @throws {InvalidStatusMessageError} When the generation is not a nonnegative safe integer, or a
   * message is stored before any change.
   */
  public static restore(state: AccountStatusMessageState): AccountStatusMessage {
    if (!Number.isSafeInteger(state.generation) || state.generation < 0) {
      throw new InvalidStatusMessageError('generation');
    }
    if (state.message !== null && state.generation === 0) {
      throw new InvalidStatusMessageError('generation');
    }
    return new AccountStatusMessage({ ...state, userId: state.userId.toLowerCase() });
  }

  /** The message that exists at an instant: the stored one unless it is cleared by then. */
  public currentAt(now: Date): StatusMessage | null {
    const message: StatusMessage | null = this.state.message;
    return message?.existsAt(now) === true ? message : null;
  }

  /**
   * Saves a whole message at an instant. A message equal to the current one changes nothing.
   *
   * @throws {StatusMessageClearsAtPassedError} When its `clearsAt` is not later than `now`.
   */
  public set(message: StatusMessage, now: Date): StatusMessageChange {
    if (!message.existsAt(now)) {
      throw new StatusMessageClearsAtPassedError();
    }
    const current: StatusMessage | null = this.currentAt(now);
    if (current?.equals(message) === true) {
      return { statusMessage: this, changed: null };
    }
    return this.change(message);
  }

  /** Clears the current message at an instant; without one (none stored, or expired) nothing changes. */
  public clear(now: Date): StatusMessageChange {
    if (this.currentAt(now) === null) {
      return { statusMessage: this, changed: null };
    }
    return this.change(null);
  }

  /** Stores the next message with the next generation and its fact. */
  private change(message: StatusMessage | null): StatusMessageChange {
    const generation: number = this.state.generation + 1;
    if (!Number.isSafeInteger(generation)) {
      throw new InvalidStatusMessageError('generation');
    }
    return {
      statusMessage: new AccountStatusMessage({ ...this.state, message, generation }),
      changed: {
        userId: this.state.userId,
        generation,
        statusMessage: message === null ? null : message.snapshot,
      },
    };
  }
  // #endregion
}
