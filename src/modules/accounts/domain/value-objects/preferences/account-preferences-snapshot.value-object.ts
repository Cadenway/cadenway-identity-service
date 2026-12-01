import type { DateFormat } from './date-format.value-object.js';
import type { ListDensity } from './list-density.value-object.js';
import type { WeekStart } from './week-start.value-object.js';

/**
 * The plain values of the preferences of an account (Compte › Préférences of the mockup, members
 * of `User` and `ProfilePatch` in `openapi/internal/identity-service.yaml`). The theme ("Thème") is
 * not one of them: it stays on each device.
 */
export interface AccountPreferencesSnapshot {
  // #region Properties
  /** "Format de date". */
  readonly dateFormat: DateFormat;

  /** "Début de semaine". */
  readonly weekStart: WeekStart;

  /** "Densité des listes". */
  readonly listDensity: ListDensity;

  /** "Réduire les animations"; `false` follows the setting of the device. */
  readonly reducedMotion: boolean;

  /** "Raccourcis à une touche". */
  readonly singleKeyShortcuts: boolean;
  // #endregion
}
