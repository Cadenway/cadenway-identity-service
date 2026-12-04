/**
 * Type GetRecentAuthenticationOutput
 *
 * @description
 * The session's current window, a stale open session and its two-step enrollment, or a missing
 * session. The accounts module selects the required confirmation method when the window is stale.
 */
export type GetRecentAuthenticationOutput =
  | { readonly status: 'recent'; readonly authenticatedAt: Date; readonly expiresAt: Date }
  | { readonly status: 'stale'; readonly twoStepVerificationEnabled: boolean }
  | { readonly status: 'not-found' };
