import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import type { StatusMessageChange } from '../../value-objects/status-message/status-message-change.value-object.js';
import type { StatusMessageDraft } from '../../value-objects/status-message/status-message-draft.value-object.js';
import type { StatusMessageSave } from '../../value-objects/status-message/status-message-save.value-object.js';
import { StatusMessage } from '../../value-objects/status-message/status-message.value-object.js';
import type { AccountStatusMessageState } from './account-status-message-state.aggregate.js';

/**
 * The personal status message of an account (Compte › Profil, "Message de statut"; routes
 * `/internal/v1/users/{userId}/status-message` and event `user.status-message-changed.v1` of
 * `@cadenway/contracts` 0.48.0). Rules:
 *
 * - the message belongs to the account, never to an organization;
 * - expiry is computed: a stored message whose `clearsAt` is at or before now does not exist, and
 *   nothing happens at that instant (no job, no event, no version);
 * - a save names the whole message and replaces the current one; its `clearsAt` is computed from
 *   `clearAfter` with the save instant and the time zone of the profile;
 * - a save equal to the current message (same pictogram, trimmed text, `clearAfter` and computed
 *   `clearsAt`), and a clearing without a current message, change nothing;
 * - a stored message that breaks a rule (unreadable) does not exist for a read or a save, but a
 *   clearing removes it as it removes a current one, so that no release reads it again;
 * - each actual change moves the status message version to the next one, starting from 0. That
 *   version is apart from the account version, which a status message never moves: the Profil form
 *   saves the profile with `If-Match` beside it.
 */
export class AccountStatusMessage {
  // #region Properties
  /** Account that owns the message. */
  public get userId(): string {
    return this.state.userId;
  }

  /** IANA time zone of the profile. */
  public get timeZone(): string {
    return this.state.timeZone;
  }

  /** The stored message, which may have expired since, or `null`. */
  public get stored(): StatusMessage | null {
    return this.state.message;
  }

  /** Whether the row stores a message that breaks a rule of the domain, read as absent. */
  public get unreadable(): boolean {
    return this.state.unreadable === true;
  }

  /** Version of the status message, 0 before the first change; an expiry never moves it. */
  public get version(): number {
    return this.state.version;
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
   * @throws {InvalidStatusMessageError} When the version is not a nonnegative safe integer, a
   * message is stored before any change, or a message is both restored and unreadable.
   */
  public static restore(state: AccountStatusMessageState): AccountStatusMessage {
    if (!Number.isSafeInteger(state.version) || state.version < 0) {
      throw new InvalidStatusMessageError('version');
    }
    if (state.message !== null && state.version === 0) {
      throw new InvalidStatusMessageError('version');
    }
    if (state.message !== null && state.unreadable === true) {
      throw new InvalidStatusMessageError('text');
    }
    return new AccountStatusMessage({ ...state, userId: state.userId.toLowerCase() });
  }

  /** The message that exists at an instant: the stored one unless it is cleared by then. */
  public currentAt(now: Date): StatusMessage | null {
    const message: StatusMessage | null = this.state.message;
    return message?.existsAt(now) === true ? message : null;
  }

  /**
   * Saves a whole message at an instant, its `clearsAt` computed from `clearAfter` then. A message
   * equal to the current one changes nothing.
   *
   * @throws {InvalidStatusMessageError} When a member breaks its rule.
   */
  public set(draft: StatusMessageDraft, now: Date): StatusMessageSave {
    const message: StatusMessage = StatusMessage.savedAt(draft, now, this.state.timeZone);
    if (this.currentAt(now)?.equals(message) === true) {
      return { statusMessage: this, changed: null, saved: message.snapshot };
    }
    return { ...this.change(message), saved: message.snapshot };
  }

  /**
   * Clears the current message at an instant, or an unreadable stored one; without either (none
   * stored, or expired) nothing changes.
   */
  public clear(now: Date): StatusMessageChange {
    if (this.currentAt(now) === null && !this.unreadable) {
      return { statusMessage: this, changed: null };
    }
    return this.change(null);
  }

  /** Stores the next message with the next version and its fact. */
  private change(message: StatusMessage | null): StatusMessageChange {
    const version: number = this.state.version + 1;
    if (!Number.isSafeInteger(version)) {
      throw new InvalidStatusMessageError('version');
    }
    return {
      statusMessage: new AccountStatusMessage({
        ...this.state,
        message,
        unreadable: false,
        version,
      }),
      changed: {
        userId: this.state.userId,
        version,
        statusMessage: message === null ? null : message.snapshot,
      },
    };
  }
  // #endregion
}
