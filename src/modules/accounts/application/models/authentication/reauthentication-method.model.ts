/**
 * Type ReauthenticationMethod
 *
 * @description
 * A proof that confirms the person of a session ("Recent authentication" of the internal
 * contract), named in `details.methods` of `auth.reauthentication-required`: `password` or
 * `authenticator-app` for an account with a password, `email-code` or
 * `email-code-and-authenticator-app` for a verified federated account without one, `sso` or
 * `sso-and-authenticator-app` for an account of the company SSO only once the deployment setting
 * enables them, the second of each pair with two-step verification.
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
