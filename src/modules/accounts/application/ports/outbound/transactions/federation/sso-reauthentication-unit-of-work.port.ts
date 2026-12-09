import type { SsoReauthenticationStore } from './sso-reauthentication-store.port.js';

/** Opens one system transaction for the account, its session, its flows and its SAML links. */
export interface SsoReauthenticationUnitOfWork {
  // #region Methods
  /** Runs the work in one transaction and commits it. */
  run<TResult>(work: (store: SsoReauthenticationStore) => Promise<TResult>): Promise<TResult>;
  // #endregion
}
