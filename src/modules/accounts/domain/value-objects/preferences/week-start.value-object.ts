/**
 * The choices of "Début de semaine" (Compte › Préférences of the mockup), in its order: `monday`,
 * `sunday` and `saturday`, the values of `ProfilePatch.weekStart` in
 * `openapi/internal/identity-service.yaml`.
 */
export const WEEK_STARTS = ['monday', 'sunday', 'saturday'] as const;

/** The first day of the week in the calendars of the person, one of `WEEK_STARTS`. */
export type WeekStart = (typeof WEEK_STARTS)[number];

/** Whether a stored or received value is one of the choices of `WEEK_STARTS`. */
export function isWeekStart(value: unknown): value is WeekStart {
  return (WEEK_STARTS as readonly unknown[]).includes(value);
}
