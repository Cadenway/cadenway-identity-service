/**
 * The callback either issues one continuation or returns an opaque refusal. A receipt of a flow of
 * intent `link` says so in `intent`, a receipt of a re-authentication flow or of a desktop approval
 * flow in `purpose`; a sign-in receipt carries neither, as before linking existed.
 */
export type CompleteSocialSignInOutput =
  | {
      readonly kind: 'issued';
      readonly receipt: string;
      readonly expiresAt: Date;
      readonly intent?: 'link';
      readonly purpose?: 'reauthentication' | 'desktop-handoff-approval';
    }
  | { readonly kind: 'refused' }
  | { readonly kind: 'unavailable' };
