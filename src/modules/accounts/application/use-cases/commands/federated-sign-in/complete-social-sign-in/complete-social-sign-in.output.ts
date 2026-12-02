/**
 * The callback either issues one continuation or returns an opaque refusal. A receipt of a flow of
 * intent `link` says so in `intent`; a sign-in receipt carries none, as before linking existed.
 */
export type CompleteSocialSignInOutput =
  | {
      readonly kind: 'issued';
      readonly receipt: string;
      readonly expiresAt: Date;
      readonly intent?: 'link';
    }
  | { readonly kind: 'refused' }
  | { readonly kind: 'unavailable' };
