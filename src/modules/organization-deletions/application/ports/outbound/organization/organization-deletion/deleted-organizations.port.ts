import type { DeletedOrganizationPage } from '../../../../models/organization-deletion/deleted-organization-page.model.js';

/**
 * The export of the organizations deleted for good of organization-service
 * (`GET /internal/v1/deleted-organizations`), read outside any transaction.
 */
export interface DeletedOrganizations {
  // #region Methods
  /**
   * Reads the page after `cursor`, the first page for `null`; `cursor-rejected` when
   * organization-service refuses that cursor (`400 request.invalid`).
   *
   * @throws {Error} When organization-service does not answer with a valid page.
   */
  page(cursor: string | null, limit: number): Promise<DeletedOrganizationPage | 'cursor-rejected'>;
  // #endregion
}
