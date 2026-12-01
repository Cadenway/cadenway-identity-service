import { InvalidPreferenceError } from '../../errors/preferences/invalid-preference.error.js';
import type { AccountPreferencesSnapshot } from './account-preferences-snapshot.value-object.js';
import { isDateFormat } from './date-format.value-object.js';
import type { DateFormat } from './date-format.value-object.js';
import { isListDensity } from './list-density.value-object.js';
import type { ListDensity } from './list-density.value-object.js';
import { isWeekStart } from './week-start.value-object.js';
import type { WeekStart } from './week-start.value-object.js';

/**
 * The preferences of an account (Compte › Préférences of the mockup; `User` and `ProfilePatch` of
 * `openapi/internal/identity-service.yaml`, `@cadenway/contracts` 0.50.0): "Format de date",
 * "Début de semaine", "Densité des listes", "Réduire les animations" and "Raccourcis à une
 * touche". They concern the clients of the person only and never travel in an event.
 *
 * - Each enumeration is closed to the choices of the contract (`DATE_FORMATS`, `WEEK_STARTS`,
 *   `LIST_DENSITIES`) and each switch is a boolean; another value is refused with
 *   `InvalidPreferenceError`, so a stored account always matches the response schema.
 * - An account that never set them has `numeric`, `monday`, `standard`, `false` and `true`
 *   (`DEFAULT`), the defaults the contract gives a client that reads none.
 * - Each is saved alone as the person picks it: a change names any of the five, and the others
 *   are kept.
 * - The theme ("Thème") is not one of them: it stays on each device.
 */
export class AccountPreferences {
  // #region Properties
  /** The preferences of an account that never set them, as the contract defines them. */
  public static readonly DEFAULT: AccountPreferences = AccountPreferences.of({
    dateFormat: 'numeric',
    weekStart: 'monday',
    listDensity: 'standard',
    reducedMotion: false,
    singleKeyShortcuts: true,
  });

  /** "Format de date". */
  public get dateFormat(): DateFormat {
    return this.state.dateFormat;
  }

  /** "Début de semaine". */
  public get weekStart(): WeekStart {
    return this.state.weekStart;
  }

  /** "Densité des listes". */
  public get listDensity(): ListDensity {
    return this.state.listDensity;
  }

  /** "Réduire les animations". */
  public get reducedMotion(): boolean {
    return this.state.reducedMotion;
  }

  /** "Raccourcis à une touche". */
  public get singleKeyShortcuts(): boolean {
    return this.state.singleKeyShortcuts;
  }

  /** The plain values of the preferences. */
  public get snapshot(): AccountPreferencesSnapshot {
    return { ...this.state };
  }
  // #endregion

  // #region Constructor
  /** Keeps values already checked by `of`. */
  private constructor(private readonly state: AccountPreferencesSnapshot) {}
  // #endregion

  // #region Methods
  /**
   * Checks the five preferences and keeps them.
   *
   * @param values - The values, received or stored.
   * @returns The preferences.
   * @throws {InvalidPreferenceError} When one of them is outside its choices.
   */
  public static of(values: AccountPreferencesSnapshot): AccountPreferences {
    if (!isDateFormat(values.dateFormat)) throw new InvalidPreferenceError('dateFormat');
    if (!isWeekStart(values.weekStart)) throw new InvalidPreferenceError('weekStart');
    if (!isListDensity(values.listDensity)) throw new InvalidPreferenceError('listDensity');
    if (typeof values.reducedMotion !== 'boolean') {
      throw new InvalidPreferenceError('reducedMotion');
    }
    if (typeof values.singleKeyShortcuts !== 'boolean') {
      throw new InvalidPreferenceError('singleKeyShortcuts');
    }
    return new AccountPreferences({
      dateFormat: values.dateFormat,
      weekStart: values.weekStart,
      listDensity: values.listDensity,
      reducedMotion: values.reducedMotion,
      singleKeyShortcuts: values.singleKeyShortcuts,
    });
  }

  /**
   * Applies a change: each preference given replaces the current one, a preference left out
   * (`undefined`) is kept. No preference takes `null` (`ProfilePatch`), so a `null` that reaches
   * the domain is checked like any other value, and refused.
   *
   * @param change - The preferences to change; other members of a wider patch are ignored.
   * @returns The preferences after the change.
   * @throws {InvalidPreferenceError} When a preference given is outside its choices or `null`.
   */
  public with(change: Partial<AccountPreferencesSnapshot>): AccountPreferences {
    return AccountPreferences.of({
      dateFormat: this.changedOrCurrent(change, 'dateFormat'),
      weekStart: this.changedOrCurrent(change, 'weekStart'),
      listDensity: this.changedOrCurrent(change, 'listDensity'),
      reducedMotion: this.changedOrCurrent(change, 'reducedMotion'),
      singleKeyShortcuts: this.changedOrCurrent(change, 'singleKeyShortcuts'),
    });
  }

  /**
   * The value a change gives a preference, or the current one when the change leaves it out.
   * Only `undefined` means left out: `??` would also keep the current value for a `null`, which
   * `of` must see to refuse it.
   *
   * @param change - The preferences to change.
   * @param member - The preference.
   * @returns The value to check.
   */
  private changedOrCurrent<K extends keyof AccountPreferencesSnapshot>(
    change: Partial<AccountPreferencesSnapshot>,
    member: K,
  ): AccountPreferencesSnapshot[K] {
    const value: AccountPreferencesSnapshot[K] | undefined = change[member];
    if (value === undefined) {
      return this.state[member];
    }
    return value;
  }

  /**
   * The preferences that differ from other ones, in the order of the contract.
   *
   * @param other - The preferences to compare with.
   * @returns The names of the preferences that differ; empty when all five are equal.
   */
  public differencesFrom(other: AccountPreferences): readonly (keyof AccountPreferencesSnapshot)[] {
    const members: readonly (keyof AccountPreferencesSnapshot)[] = [
      'dateFormat',
      'weekStart',
      'listDensity',
      'reducedMotion',
      'singleKeyShortcuts',
    ];
    return members.filter((member) => this.state[member] !== other.state[member]);
  }
  // #endregion
}
