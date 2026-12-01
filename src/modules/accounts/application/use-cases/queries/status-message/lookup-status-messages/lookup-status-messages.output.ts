import type { StatusMessageLookupView } from '../../../../projections/status-message/status-message-lookup-view.projection.js';

/** The status messages of the requested accounts that exist (`StatusMessageLookupResult`). */
export interface LookupStatusMessagesOutput {
  // #region Properties
  /** One item per known account, in no particular order; an unknown account has none. */
  readonly items: readonly StatusMessageLookupView[];
  // #endregion
}
