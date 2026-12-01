import { InvalidStatusMessageError } from '../../errors/status-message/invalid-status-message.error.js';
import { clearsAtOf } from '../../policies/status-message/status-message-expiry.policy.js';
import { isStatusMessageClearAfter } from './status-message-clear-after.value-object.js';
import type { StatusMessageClearAfter } from './status-message-clear-after.value-object.js';
import type { StatusMessageDraft } from './status-message-draft.value-object.js';
import type { StatusMessageSnapshot } from './status-message-snapshot.value-object.js';

/** A lowercase kebab-case pictogram name, as every value of `StatusMessageIcon` is written. */
const ICON_PATTERN: RegExp = /^[a-z]+(?:-[a-z]+)*$/u;

/**
 * Whether a text holds a control character (U+0000 to U+001F, U+007F to U+009F, line breaks and
 * tabs included), a line or paragraph separator (U+2028, U+2029) or a bidirectional control
 * (U+202A to U+202E, U+2066 to U+2069), which the `StatusMessageText` pattern of the contract
 * refuses anywhere in the text, or an unpaired surrogate, which is not well-formed UTF-16 and
 * cannot be stored.
 */
function hasForbiddenCharacter(text: string): boolean {
  for (let index: number = 0; index < text.length; index += 1) {
    const code: number = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next: number = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (
      (code >= 0xdc00 && code <= 0xdfff) ||
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The invisible characters the `StatusMessageText` pattern of the contract does not count as the
 * visible one it requires: U+200B to U+200D, U+2060, U+3164 and U+2800.
 */
const INVISIBLE_CHARACTERS: ReadonlySet<number> = new Set([
  0x200b, 0x200c, 0x200d, 0x2060, 0x3164, 0x2800,
]);

/** White space as the `\s` of the contract pattern reads it, which `trim` also removes. */
const WHITE_SPACE: RegExp = /^\s$/u;

/**
 * Whether a text holds one visible character, as the `StatusMessageText` pattern requires: one that
 * is neither white space nor one of `INVISIBLE_CHARACTERS` (controls are refused apart).
 */
function hasVisibleCharacter(text: string): boolean {
  for (const character of text) {
    const code: number = character.codePointAt(0) ?? 0;
    if (!INVISIBLE_CHARACTERS.has(code) && !WHITE_SPACE.test(character)) return true;
  }
  return false;
}

/** First instant after year 9999, where `toISOString` leaves the RFC 3339 form. */
const AFTER_YEAR_9999: number = Date.UTC(10_000, 0, 1);

/**
 * Whether an instant can be written as the RFC 3339 `date-time` of the contract: a finite instant
 * from year 0000 to 9999. PostgreSQL stores later ones, which `toISOString` writes with an expanded
 * year (`+010000-…`) that the response and event validators refuse.
 */
function isContractInstant(instant: Date): boolean {
  const time: number = instant.getTime();
  return Number.isFinite(time) && instant.getUTCFullYear() >= 0 && time < AFTER_YEAR_9999;
}

/**
 * The status message of an account ("Message de statut" of Compte › Profil, schemas
 * `StatusMessageInput` and `StatusMessage` of `@cadenway/contracts`): a pictogram, a one-line text,
 * the "Effacer après" choice and the instant it is cleared.
 *
 * - The pictogram is kept as an opaque lowercase kebab-case name: the contract validator restricts
 *   the input to `StatusMessageIcon`, the stored value is returned as the extensible
 *   `StatusMessageIconValue`, and this service has no behavior per pictogram.
 * - The surrounding white space of the text is removed before it is stored; the trimmed text has 1
 *   to 80 UTF-16 code units (the counter "n / 80" of the dialog), stays on one line and holds one
 *   visible character, as the `StatusMessageText` pattern says, so that a message restored from
 *   the database always matches the response and event schemas.
 * - `clearsAt` is computed by the service from `clearAfter` at the save (`clearsAtOf`), and is
 *   `null` exactly for `never`.
 */
export class StatusMessage {
  // #region Properties
  /** Longest pictogram name kept, a bound on an opaque token. */
  public static readonly ICON_MAX_LENGTH: number = 32;

  /** Longest text, in UTF-16 code units (`StatusMessageText` of the contract). */
  public static readonly TEXT_MAX_LENGTH: number = 80;

  /** Pictogram of the message. */
  public get icon(): string {
    return this.state.icon;
  }

  /** Trimmed text of the message. */
  public get text(): string {
    return this.state.text;
  }

  /** The "Effacer après" choice the message was saved with. */
  public get clearAfter(): StatusMessageClearAfter {
    return this.state.clearAfter;
  }

  /** Instant from which the message no longer exists, or `null`; a copy. */
  public get clearsAt(): Date | null {
    return this.state.clearsAt === null ? null : new Date(this.state.clearsAt);
  }

  /** The plain values of the message, with its own copy of `clearsAt`. */
  public get snapshot(): StatusMessageSnapshot {
    return {
      icon: this.icon,
      text: this.text,
      clearAfter: this.clearAfter,
      clearsAt: this.clearsAt,
    };
  }
  // #endregion

  // #region Constructor
  /** Keeps values already normalized by `of`. */
  private constructor(private readonly state: StatusMessageSnapshot) {}
  // #endregion

  // #region Methods
  /**
   * Normalizes a message as saved or restored: trims the text and checks every member.
   *
   * @throws {InvalidStatusMessageError} When a member breaks its rule.
   */
  public static of(values: StatusMessageSnapshot): StatusMessage {
    if (values.icon.length > StatusMessage.ICON_MAX_LENGTH || !ICON_PATTERN.test(values.icon)) {
      throw new InvalidStatusMessageError('icon');
    }
    const text: string = values.text.trim();
    if (
      text.length === 0 ||
      text.length > StatusMessage.TEXT_MAX_LENGTH ||
      hasForbiddenCharacter(text) ||
      !hasVisibleCharacter(text)
    ) {
      throw new InvalidStatusMessageError('text');
    }
    if (!isStatusMessageClearAfter(values.clearAfter)) {
      throw new InvalidStatusMessageError('clearAfter');
    }
    if (
      (values.clearsAt !== null && !isContractInstant(values.clearsAt)) ||
      (values.clearAfter === 'never') !== (values.clearsAt === null)
    ) {
      throw new InvalidStatusMessageError('clearsAt');
    }
    return new StatusMessage({
      icon: values.icon,
      text,
      clearAfter: values.clearAfter,
      clearsAt: values.clearsAt === null ? null : new Date(values.clearsAt),
    });
  }

  /**
   * Builds the message a save stores: its `clearsAt` is computed from `clearAfter` at the save
   * instant, in the time zone of the profile for `today`.
   *
   * @throws {InvalidStatusMessageError} When a member breaks its rule.
   */
  public static savedAt(draft: StatusMessageDraft, savedAt: Date, timeZone: string): StatusMessage {
    return StatusMessage.of({
      icon: draft.icon,
      text: draft.text,
      clearAfter: draft.clearAfter,
      clearsAt: clearsAtOf(draft.clearAfter, savedAt, timeZone),
    });
  }

  /** Whether the message still exists at an instant: always without `clearsAt`, else before it. */
  public existsAt(now: Date): boolean {
    return this.state.clearsAt === null || this.state.clearsAt.getTime() > now.getTime();
  }

  /** Whether both messages have the same pictogram, trimmed text, `clearAfter` and `clearsAt`. */
  public equals(other: StatusMessage): boolean {
    return (
      this.state.icon === other.state.icon &&
      this.state.text === other.state.text &&
      this.state.clearAfter === other.state.clearAfter &&
      (this.state.clearsAt?.getTime() ?? null) === (other.state.clearsAt?.getTime() ?? null)
    );
  }
  // #endregion
}
