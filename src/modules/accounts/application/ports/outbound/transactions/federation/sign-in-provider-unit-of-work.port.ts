import type { UnitOfWorkOptions } from '../../../../models/transactions/unit-of-work-options.model.js';
import type { SignInProviderStore } from './sign-in-provider-store.port.js';

/** Opens one system transaction for the account, its flows and its links, then commits it. */
export interface SignInProviderUnitOfWork {
  // #region Methods
  /** Runs the work in one transaction and wakes the outbox relay after a commit that appended. */
  run<TResult>(
    work: (store: SignInProviderStore) => Promise<TResult>,
    options?: UnitOfWorkOptions,
  ): Promise<TResult>;
  // #endregion
}
