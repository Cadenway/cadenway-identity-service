import type { DeletedOrganization } from './deleted-organization.model.js';

/** One page of the export of the organizations deleted for good. */
export interface DeletedOrganizationPage {
  // #region Properties
  /** The tombstones, in the order of their deletion. */
  readonly items: readonly DeletedOrganization[];

  /** The cursor of the next page, `null` at the end of the tombstones known at the read. */
  readonly nextCursor: string | null;
  // #endregion
}
