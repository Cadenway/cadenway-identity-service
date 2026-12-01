/**
 * The choices of "Format de date" (Compte › Préférences of the mockup), in its order: `numeric`
 * ("08/11/2026"), `abbreviated` ("8 nov. 2026") and `iso` ("2026-11-08"), the values of
 * `ProfilePatch.dateFormat` in `openapi/internal/identity-service.yaml`.
 */
export const DATE_FORMATS = ['numeric', 'abbreviated', 'iso'] as const;

/** How dates are written in the clients of the person, one of `DATE_FORMATS`. */
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Whether a stored or received value is one of the choices of `DATE_FORMATS`. */
export function isDateFormat(value: unknown): value is DateFormat {
  return (DATE_FORMATS as readonly unknown[]).includes(value);
}
