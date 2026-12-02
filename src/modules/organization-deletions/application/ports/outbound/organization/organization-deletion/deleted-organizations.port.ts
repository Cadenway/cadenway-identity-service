import type { DeletedOrganizationPage } from '../../../../models/organization-deletion/deleted-organization-page.model.js';

/**
 * The export of the organizations deleted for good of organization-service
 * (`GET /internal/v1/deleted-organizations`), read outside any transaction.
 */
export interface DeletedOrganizations {
  // #region Methods
  /**
   * Reads the page after `cursor`, the first page for `null`.
   *
   * @throws {Error} When organization-service does not answer with a valid page.
   */
  page(cursor: string | null, limit: number): Promise<DeletedOrganizationPage>;
  // #endregion
}
