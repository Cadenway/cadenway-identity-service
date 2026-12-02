/**
 * Where the deletion of an organization stands for this service: no transition applied yet, a
 * scheduling or a cancellation as the last applied by `deletionSequence`, or the final deletion.
 */
export type OrganizationDeletionStatus = 'none' | 'scheduled' | 'cancelled' | 'deleted';
