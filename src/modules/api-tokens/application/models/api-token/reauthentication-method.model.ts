/**
 * Type ReauthenticationMethod
 *
 * @description
 * A proof named in `details.methods` of `auth.reauthentication-required` ("Recent authentication"
 * of the internal contract), as the accounts module chooses it for the actor.
 *
 * @type {'password' | 'authenticator-app' | 'email-code' | 'email-code-and-authenticator-app' | 'sso' | 'sso-and-authenticator-app'}
 */
export type ReauthenticationMethod =
  | 'password'
  | 'authenticator-app'
  | 'email-code'
  | 'email-code-and-authenticator-app'
  | 'sso'
  | 'sso-and-authenticator-app';
