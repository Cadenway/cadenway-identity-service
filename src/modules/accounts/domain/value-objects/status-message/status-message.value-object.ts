import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import type { StatusMessageSnapshot } from './status-message-snapshot.value-object.js';

/** A lowercase kebab-case pictogram name, as every value of `StatusMessageIcon` is written. */
const ICON_PATTERN: RegExp = /^[a-z]+(?:-[a-z]+)*$/u;

/**
 * Whether a text holds a C0 control character (U+0000 to U+001F, line breaks and tabs included) or
 * DEL, which the `StatusMessageText` pattern of the contract refuses.
 */
function hasControlCharacter(text: string): boolean {
  for (let index: number = 0; index < text.length; index += 1) {
    const code: number = text.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * The status message of an account ("Message de statut" of Compte › Profil, schemas
 * `StatusMessageInput` and `StatusMessage` of `components/status-message.yaml`): a pictogram, a
 * one-line text and the instant it is cleared.
 *
 * - The pictogram is kept as an opaque lowercase kebab-case name: the contract validator restricts
 *   the input to `StatusMessageIcon`, the stored value is returned as the extensible
 *   `StatusMessageIconValue`, and this service has no behavior per pictogram, so a pictogram added
 *   to the contract needs no change here.
 * - The surrounding white space of the text is removed before it is stored; the trimmed text has 1
 *   to 80 code points and no control character (one line). The contract counts UTF-16 code units,
 *   so a text it accepts always fits here.
 * - `clearsAt` is the instant from which the message no longer exists, `null` for "Jamais".
 */
export class StatusMessage {
  // #region Properties
  /** Longest pictogram name kept, a bound on an opaque token. */
  public static readonly ICON_MAX_LENGTH: number = 32;

  /** Longest text, in code points (`maxLength: 80` of `StatusMessageText`). */
  public static readonly TEXT_MAX_LENGTH: number = 80;

  /** Pictogram of the message. */
  public get icon(): string {
    return this.state.icon;
  }

  /** Trimmed text of the message. */
  public get text(): string {
    return this.state.text;
  }

  /** Instant from which the message no longer exists, or `null`; a copy. */
  public get clearsAt(): Date | null {
    return this.state.clearsAt === null ? null : new Date(this.state.clearsAt);
  }

  /** The plain values of the message, with its own copy of `clearsAt`. */
  public get snapshot(): StatusMessageSnapshot {
    return { icon: this.icon, text: this.text, clearsAt: this.clearsAt };
  }
  // #endregion

  // #region Constructor
  /** Keeps values already normalized by `of`. */
  private constructor(private readonly state: StatusMessageSnapshot) {}
  // #endregion

  // #region Methods
  /**
   * Normalizes a message as saved or as stored: trims the text and checks every member.
   *
   * @throws {InvalidStatusMessageError} When a member breaks its rule.
   */
  public static of(values: StatusMessageSnapshot): StatusMessage {
    if (values.icon.length > StatusMessage.ICON_MAX_LENGTH || !ICON_PATTERN.test(values.icon)) {
      throw new InvalidStatusMessageError('icon');
    }
    const text: string = values.text.trim();
    const length: number = Array.from(text).length;
    if (length === 0 || length > StatusMessage.TEXT_MAX_LENGTH || hasControlCharacter(text)) {
      throw new InvalidStatusMessageError('text');
    }
    if (values.clearsAt !== null && !Number.isFinite(values.clearsAt.getTime())) {
      throw new InvalidStatusMessageError('clearsAt');
    }
    return new StatusMessage({
      icon: values.icon,
      text,
      clearsAt: values.clearsAt === null ? null : new Date(values.clearsAt),
    });
  }

  /** Whether the message still exists at an instant: always without `clearsAt`, else before it. */
  public existsAt(now: Date): boolean {
    return this.state.clearsAt === null || this.state.clearsAt.getTime() > now.getTime();
  }

  /** Whether both messages have the same pictogram, trimmed text and `clearsAt` instant. */
  public equals(other: StatusMessage): boolean {
    return (
      this.state.icon === other.state.icon &&
      this.state.text === other.state.text &&
      (this.state.clearsAt?.getTime() ?? null) === (other.state.clearsAt?.getTime() ?? null)
    );
  }
  // #endregion
}
