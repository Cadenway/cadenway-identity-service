import { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type states from '../../schemas/organization-deletion/organization-deletion-state.schema.js';

/** A row of `organization_deletion_states`. */
export type OrganizationDeletionRow = typeof states.$inferSelect;

/** Maps a row to the deletion it stores. */
export function toOrganizationDeletion(row: OrganizationDeletionRow): OrganizationDeletion {
  return OrganizationDeletion.restore({
    organizationId: row.organizationId,
    status: row.status,
    deletionSequence: row.deletionSequence,
    deletedAt: row.deletedAt,
    erasedAt: row.erasedAt,
    erasureAttempts: row.erasureAttempts,
    nextErasureAt: row.nextErasureAt,
  });
}
