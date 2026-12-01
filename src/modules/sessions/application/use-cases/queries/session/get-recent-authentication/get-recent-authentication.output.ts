/**
 * Type GetRecentAuthenticationOutput
 *
 * @description
 * What the gateway learns of the session of its request: `recent` with the window that counts for
 * the account (`200 RecentAuthentication`), `stale` for an open session without one, with whether
 * the account has two-step verification, which gives the methods of the refusal
 * (`403 auth.reauthentication-required`), or `not-found` when it is not an open session of the
 * person (`404 session.not-found`).
 */
export type GetRecentAuthenticationOutput =
  | { readonly status: 'recent'; readonly authenticatedAt: Date; readonly expiresAt: Date }
  | { readonly status: 'stale'; readonly twoStepVerificationEnabled: boolean }
  | { readonly status: 'not-found' };
