/**
 * The choices of "Effacer après" of the status message dialog (Compte › Profil), in its order:
 * `30-minutes` ("30 min"), `1-hour` ("1 h"), `4-hours` ("4 h"), `today` ("Aujourd’hui") and
 * `never` ("Jamais"), the values of `StatusMessageClearAfter` in `@cadenway/contracts`.
 */
export const STATUS_MESSAGE_CLEAR_AFTER = [
  '30-minutes',
  '1-hour',
  '4-hours',
  'today',
  'never',
] as const;

/** When a status message is cleared, one of `STATUS_MESSAGE_CLEAR_AFTER`. */
export type StatusMessageClearAfter = (typeof STATUS_MESSAGE_CLEAR_AFTER)[number];

/** Whether a stored or received value is one of the choices of `STATUS_MESSAGE_CLEAR_AFTER`. */
export function isStatusMessageClearAfter(value: string): value is StatusMessageClearAfter {
  return (STATUS_MESSAGE_CLEAR_AFTER as readonly string[]).includes(value);
}
