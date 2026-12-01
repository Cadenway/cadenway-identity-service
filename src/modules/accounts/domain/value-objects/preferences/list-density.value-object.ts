/**
 * The choices of "Densité des listes" (Compte › Préférences of the mockup), in its order:
 * `compact`, `standard` and `comfortable`, the values of `ProfilePatch.listDensity` in
 * `openapi/internal/identity-service.yaml`.
 */
export const LIST_DENSITIES = ['compact', 'standard', 'comfortable'] as const;

/** How tightly the lists of the person are laid out, one of `LIST_DENSITIES`. */
export type ListDensity = (typeof LIST_DENSITIES)[number];

/** Whether a stored or received value is one of the choices of `LIST_DENSITIES`. */
export function isListDensity(value: unknown): value is ListDensity {
  return (LIST_DENSITIES as readonly unknown[]).includes(value);
}
