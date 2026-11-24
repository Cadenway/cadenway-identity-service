import type { StatusMessageStore } from './status-message-store.port.js';

/** Owns the commit and rollback boundary of a status message operation. */
export interface StatusMessageUnitOfWork {
  // #region Methods
  /** Runs the operation in a single system transaction, read-only when asked. */
  run<T>(
    work: (store: StatusMessageStore) => Promise<T>,
    options?: { readonly readOnly: boolean },
  ): Promise<T>;
  // #endregion
}
