import { Module } from '@nestjs/common';

import { deletedOrganizationsProvider } from './composition/providers/adapters/membership/deleted-organizations.provider.js';
import { memberEventsHandlerProvider } from './composition/providers/adapters/membership/member-events-handler.provider.js';
import { memberEventsRedeliveryProvider } from './composition/providers/adapters/membership/member-events-redelivery.provider.js';
import { systemUnitOfWorkProvider } from './composition/providers/adapters/membership/system-unit-of-work.provider.js';
import { tenantUnitOfWorkProvider } from './composition/providers/adapters/membership/tenant-unit-of-work.provider.js';
import { applyMembershipChangeProvider } from './composition/providers/use-cases/membership/apply-membership-change.provider.js';
import { applyOwnershipTransferProvider } from './composition/providers/use-cases/membership/apply-ownership-transfer.provider.js';
import { eraseOrganizationMembershipsProvider } from './composition/providers/use-cases/membership/erase-organization-memberships.provider.js';
import { checkOrganizationDeletedProvider } from './composition/providers/use-cases/membership/check-organization-deleted.provider.js';
import { findActiveMembershipProvider } from './composition/providers/use-cases/membership/find-active-membership.provider.js';
import { findAuthoritativeMembershipProvider } from './composition/providers/use-cases/membership/find-authoritative-membership.provider.js';
import { findOrganizationMemberProvider } from './composition/providers/use-cases/membership/find-organization-member.provider.js';
import { findOwnedOrganizationsProvider } from './composition/providers/use-cases/membership/find-owned-organizations.provider.js';
import { findUserMembershipsProvider } from './composition/providers/use-cases/membership/find-user-memberships.provider.js';
import { listOrganizationMembersProvider } from './composition/providers/use-cases/membership/list-organization-members.provider.js';
import { lockActiveMembershipProvider } from './composition/providers/use-cases/membership/lock-active-membership.provider.js';
import { recordDeletedOrganizationProvider } from './composition/providers/use-cases/membership/record-deleted-organization.provider.js';
import { CheckOrganizationDeleted } from './public/membership/check-organization-deleted.js';
import { EraseOrganizationMemberships } from './public/membership/erase-organization-memberships.js';
import { FindActiveMembership } from './public/membership/find-active-membership.js';
import { FindAuthoritativeMembership } from './public/membership/find-authoritative-membership.js';
import { FindOrganizationMember } from './public/membership/find-organization-member.js';
import { FindOwnedOrganizations } from './public/membership/find-owned-organizations.js';
import { FindUserMemberships } from './public/membership/find-user-memberships.js';
import { ListOrganizationMembers } from './public/membership/list-organization-members.js';
import { LockActiveMembership } from './public/membership/lock-active-membership.js';
import { RecordDeletedOrganization } from './public/membership/record-deleted-organization.js';

/**
 * Class MembershipsModule
 *
 * @description
 * Composition root of the copy of the memberships of organization-service (see its `MODULE.md`):
 * the handler of the three member events and of the transfer of ownership with their redelivery
 * schedule, and the reading the
 * sessions and api-tokens modules consume through `FindActiveMembership`, the provider it exports.
 */
@Module({
  providers: [
    tenantUnitOfWorkProvider,
    systemUnitOfWorkProvider,
    deletedOrganizationsProvider,
    applyMembershipChangeProvider,
    applyOwnershipTransferProvider,
    findActiveMembershipProvider,
    checkOrganizationDeletedProvider,
    findAuthoritativeMembershipProvider,
    lockActiveMembershipProvider,
    findOwnedOrganizationsProvider,
    findUserMembershipsProvider,
    findOrganizationMemberProvider,
    listOrganizationMembersProvider,
    recordDeletedOrganizationProvider,
    eraseOrganizationMembershipsProvider,
    memberEventsRedeliveryProvider,
    memberEventsHandlerProvider,
  ],
  exports: [
    FindActiveMembership,
    CheckOrganizationDeleted,
    FindAuthoritativeMembership,
    LockActiveMembership,
    FindOwnedOrganizations,
    FindUserMemberships,
    FindOrganizationMember,
    ListOrganizationMembers,
    RecordDeletedOrganization,
    EraseOrganizationMemberships,
  ],
})
export class MembershipsModule {}
