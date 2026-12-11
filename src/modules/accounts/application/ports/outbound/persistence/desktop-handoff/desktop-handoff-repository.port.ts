import type { ApprovalLookup } from '../../../../models/desktop-handoff/approval-lookup.model.js';
import type { DesktopHandoffApproval } from '../../../../models/desktop-handoff/desktop-handoff-approval.model.js';
import type { DesktopHandoffCode } from '../../../../models/desktop-handoff/desktop-handoff-code.model.js';

/**
 * Interface DesktopHandoffRepository
 *
 * @description
 * The desktop sign-in handoff approvals (`desktop_handoff_approvals`) and codes
 * (`desktop_handoff_codes`) of the accounts. Each write also deletes the rows of the account that
 * expired, so neither table keeps more than a few rows per account.
 */
export interface DesktopHandoffRepository {
  // #region Methods
  /**
   * Method replaceApproval
   *
   * @description
   * Deletes the approvals of the session not used yet, and the expired ones of the account, then
   * stores the new one under a new id.
   *
   * @param {Omit<DesktopHandoffApproval, 'id'>} approval - The new approval.
   * @param {Date} now - The time of the confirmation.
   * @returns {Promise<string>} The id of the stored approval.
   */
  replaceApproval(approval: Omit<DesktopHandoffApproval, 'id'>, now: Date): Promise<string>;

  /**
   * Method takeApproval
   *
   * @description
   * Deletes the approval the lookup names when it matches every condition of the lookup.
   *
   * @param {ApprovalLookup} lookup - The approval and what it must match.
   * @returns {Promise<boolean>} Whether such an approval existed, now consumed.
   */
  takeApproval(lookup: ApprovalLookup): Promise<boolean>;

  /**
   * Method storeCode
   *
   * @description
   * Deletes the expired codes of the account, then stores the new one.
   *
   * @param {DesktopHandoffCode} code - The code, by its hash.
   * @param {Date} now - The time of the issue.
   * @returns {Promise<void>} Resolves once stored.
   */
  storeCode(code: DesktopHandoffCode, now: Date): Promise<void>;

  /**
   * Method takeCode
   *
   * @description
   * Deletes the code of this hash and returns it, whatever its expiry: once taken, no other
   * redemption finds it.
   *
   * @param {string} codeHash - The SHA-256 of the code, hexadecimal.
   * @returns {Promise<DesktopHandoffCode | null>} The code, or `null` when unknown or taken.
   */
  takeCode(codeHash: string): Promise<DesktopHandoffCode | null>;

  /**
   * Method databaseTime
   *
   * @description
   * The current time of the database clock, read when called (not at the start of the
   * transaction).
   *
   * @returns {Promise<Date>} The time.
   */
  databaseTime(): Promise<Date>;
  // #endregion
}
