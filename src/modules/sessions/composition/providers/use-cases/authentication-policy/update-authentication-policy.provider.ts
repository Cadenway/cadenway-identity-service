import type { FactoryProvider } from '@nestjs/common';

import { FindAuthoritativeMembership } from '../../../../../memberships/public/membership/find-authoritative-membership.js';
import type { ReauthenticationMethods } from '../../../../application/ports/outbound/accounts/authentication-policy/reauthentication-methods.port.js';
import type { OrganizationMembers } from '../../../../application/ports/outbound/memberships/authentication-policy/organization-members.port.js';
import type { Clock } from '../../../../application/ports/outbound/time/session/clock.port.js';
import type { SessionsUnitOfWork } from '../../../../application/ports/outbound/transactions/session/sessions-unit-of-work.port.js';
import { UpdateAuthenticationPolicy } from '../../../../application/use-cases/commands/authentication-policy/update-authentication-policy/update-authentication-policy.use-case.js';
import { ORGANIZATION_MEMBERS } from '../../../tokens/authentication-policy/organization-members.token.js';
import { REAUTHENTICATION_METHODS } from '../../../tokens/authentication-policy/reauthentication-methods.token.js';
import { CLOCK } from '../../../tokens/session/clock.token.js';
import { TENANT_UNIT_OF_WORK } from '../../../tokens/session/tenant-unit-of-work.token.js';

/**
 * Constant updateAuthenticationPolicyProvider
 *
 * @description
 * Builds `UpdateAuthenticationPolicy` on the tenant unit of work of the organization of the internal token.
 *
 * @type {FactoryProvider<UpdateAuthenticationPolicy>}
 */
export const updateAuthenticationPolicyProvider: FactoryProvider<UpdateAuthenticationPolicy> = {
  provide: UpdateAuthenticationPolicy,
  inject: [
    TENANT_UNIT_OF_WORK,
    ORGANIZATION_MEMBERS,
    CLOCK,
    FindAuthoritativeMembership,
    REAUTHENTICATION_METHODS,
  ],
  useFactory: (
    unitOfWork: SessionsUnitOfWork,
    members: OrganizationMembers,
    clock: Clock,
    authority: FindAuthoritativeMembership | null,
    reauthenticationMethods: ReauthenticationMethods,
  ): UpdateAuthenticationPolicy =>
    new UpdateAuthenticationPolicy(
      unitOfWork,
      members,
      clock,
      authority === null
        ? null
        : { find: (organizationId, userId) => authority.execute({ organizationId, userId }) },
      reauthenticationMethods,
    ),
};
