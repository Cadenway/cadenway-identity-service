import { CONFIG, InternalTokenSigner } from '@cadenway/nest-common';
import { SystemTransactionRunner, TenantTransactionRunner } from '@cadenway/nest-common/database';
import { JobProducer, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { EventConsumers } from '@cadenway/nest-messaging';
import type { EventRedelivery } from '@cadenway/nest-messaging';
import { Module } from '@nestjs/common';
import type { Provider } from '@nestjs/common';

import type { AppConfig } from '../../config/app-config.js';
import {
  ORGANIZATION_DELETION_RECOVERY_CRON,
  ORGANIZATION_DELETION_RECOVERY_QUEUE,
  ORGANIZATION_ERASURE_QUEUE,
  ORGANIZATION_SESSION_CLEARANCE_QUEUE,
} from '../../config/job-queues.js';
import { SystemClock } from '../../infrastructure/system-clock.js';
import { AccountsModule } from '../accounts/accounts.module.js';
import { EraseOrganizationSamlData } from '../accounts/public/federated-sign-in/erase-organization-saml-data.js';
import { ApiTokensModule } from '../api-tokens/api-tokens.module.js';
import { EraseOrganizationApiTokens } from '../api-tokens/public/api-token/erase-organization-api-tokens.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { EraseOrganizationMemberships } from '../memberships/public/membership/erase-organization-memberships.js';
import { RecordDeletedOrganization } from '../memberships/public/membership/record-deleted-organization.js';
import { ClearOrganizationSessions } from '../sessions/public/session/clear-organization-sessions.js';
import { EndOrganizationSessions } from '../sessions/public/session/end-organization-sessions.js';
import { EraseOrganizationSessionData } from '../sessions/public/session/erase-organization-session-data.js';
import { SessionsModule } from '../sessions/sessions.module.js';
import type { OrganizationContexts } from './application/ports/outbound/context/organization-deletion/organization-contexts.port.js';
import type { OrganizationDataEraser } from './application/ports/outbound/erasure/organization-deletion/organization-data-eraser.port.js';
import type { MembershipTombstones } from './application/ports/outbound/memberships/organization-deletion/membership-tombstones.port.js';
import type { DeletedOrganizations } from './application/ports/outbound/organization/organization-deletion/deleted-organizations.port.js';
import type { OrganizationSessions } from './application/ports/outbound/sessions/organization-deletion/organization-sessions.port.js';
import type { Clock } from './application/ports/outbound/time/organization-deletion/clock.port.js';
import type { DeletionRecoveryUnitOfWork } from './application/ports/outbound/transactions/organization-deletion/deletion-recovery-unit-of-work.port.js';
import type { OrganizationDeletionsUnitOfWork } from './application/ports/outbound/transactions/organization-deletion/organization-deletions-unit-of-work.port.js';
import { ApplyOrganizationDeleted } from './application/use-cases/commands/organization-deletion/apply-organization-deleted/apply-organization-deleted.use-case.js';
import { ApplyOrganizationDeletionCancelled } from './application/use-cases/commands/organization-deletion/apply-organization-deletion-cancelled/apply-organization-deletion-cancelled.use-case.js';
import { ApplyOrganizationDeletionScheduled } from './application/use-cases/commands/organization-deletion/apply-organization-deletion-scheduled/apply-organization-deletion-scheduled.use-case.js';
import { ClearScheduledOrganizationSessions } from './application/use-cases/commands/organization-deletion/clear-scheduled-organization-sessions/clear-scheduled-organization-sessions.use-case.js';
import { EraseDeletedOrganization } from './application/use-cases/commands/organization-deletion/erase-deleted-organization/erase-deleted-organization.use-case.js';
import { StartDeletionRecovery } from './application/use-cases/commands/organization-deletion/start-deletion-recovery/start-deletion-recovery.use-case.js';
import { RecoverDeletedOrganizations } from './application/use-cases/commands/organization-deletion/recover-deleted-organizations/recover-deleted-organizations.use-case.js';
import { JobsDeletionRecoveryTrigger } from './infrastructure/jobs/pg-boss/organization-deletion/jobs-deletion-recovery-trigger.adapter.js';
import { KitOrganizationContexts } from './infrastructure/adapters/context/kit-organization-contexts.adapter.js';
import { OrganizationDeletedOrganizations } from './infrastructure/adapters/organization/deleted-organizations.adapter.js';
import { SystemDeletionRecoveryUnitOfWork } from './infrastructure/persistence/drizzle/transactions/organization-deletion/system-deletion-recovery.unit-of-work.js';
import { TenantOrganizationDeletionsUnitOfWork } from './infrastructure/persistence/drizzle/transactions/organization-deletion/tenant-organization-deletions.unit-of-work.js';
import { OrganizationDeletionJobsHandler } from './presentation/jobs/handlers/organization-deletion/organization-deletion-jobs.handler.js';
import { OrganizationDeletionEventsHandler } from './presentation/messaging/handlers/organization-deletion/organization-deletion-events.handler.js';

/** Identifies the tenant unit of work of the deletion state. */
const UNIT_OF_WORK: unique symbol = Symbol('OrganizationDeletionsUnitOfWork');

/** Identifies the system unit of work of the recovery. */
const RECOVERY_UNIT_OF_WORK: unique symbol = Symbol('DeletionRecoveryUnitOfWork');

/** Identifies the sessions of an organization, bound to the sessions module. */
const ORGANIZATION_SESSIONS: unique symbol = Symbol('OrganizationDeletionSessions');

/** Identifies the organization contexts of the trusted entry points. */
const CONTEXTS: unique symbol = Symbol('OrganizationDeletionContexts');

/** Identifies the clock of the module. */
const CLOCK: unique symbol = Symbol('OrganizationDeletionsClock');

/** Identifies the export of organization-service. */
const DELETED_ORGANIZATIONS: unique symbol = Symbol('DeletedOrganizations');

/**
 * Identifies the redelivery schedule of the three consumers. The schedule of the copy of the
 * memberships: 1 s, 5 s, 30 s, 2 min, 10 min, 30 min, then every hour, 32 deliveries (about
 * 25 h 43 min), so a final deletion outlasts an outage of the database shorter than a day.
 */
const REDELIVERY: unique symbol = Symbol('OrganizationDeletionEventsRedelivery');

/**
 * Constant providers
 *
 * @description
 * The ports, the use cases and the handlers of the module. The cross-module ports are bound to the
 * public operations of the memberships, sessions, api-tokens and accounts modules; each joins the
 * transaction of its kind open in the context of its call.
 *
 * @type {Provider[]}
 */
const providers: Provider[] = [
  {
    provide: UNIT_OF_WORK,
    inject: [TenantTransactionRunner, JobProducer],
    useFactory: (
      runner: TenantTransactionRunner,
      jobs: JobProducer,
    ): OrganizationDeletionsUnitOfWork => new TenantOrganizationDeletionsUnitOfWork(runner, jobs),
  },
  {
    provide: RECOVERY_UNIT_OF_WORK,
    inject: [SystemTransactionRunner],
    useFactory: (runner: SystemTransactionRunner): DeletionRecoveryUnitOfWork =>
      new SystemDeletionRecoveryUnitOfWork(runner),
  },
  {
    provide: StartDeletionRecovery,
    inject: [SystemTransactionRunner, JobProducer],
    useFactory: (runner: SystemTransactionRunner, jobs: JobProducer): StartDeletionRecovery =>
      new StartDeletionRecovery(new JobsDeletionRecoveryTrigger(runner, jobs)),
  },
  { provide: CONTEXTS, useFactory: (): OrganizationContexts => new KitOrganizationContexts() },
  { provide: CLOCK, useFactory: (): Clock => new SystemClock() },
  {
    provide: REDELIVERY,
    useValue: Object.freeze({
      delaysMs: Object.freeze([1_000, 5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000]),
      maxDeliveries: 32,
    }),
  },
  {
    provide: DELETED_ORGANIZATIONS,
    inject: [CONFIG],
    useFactory: async (config: AppConfig): Promise<DeletedOrganizations> => {
      const origin = config.ORGANIZATION_SERVICE_URL;
      const privateJwk = config.IDENTITY_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK;
      if (origin === undefined || privateJwk === undefined) {
        return {
          page: () =>
            Promise.reject(new Error('The export of deleted organizations is not configured.')),
        };
      }
      const signer = await InternalTokenSigner.create({ issuer: 'identity-service', privateJwk });
      return new OrganizationDeletedOrganizations(origin, signer);
    },
  },
  {
    provide: ApplyOrganizationDeletionScheduled,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (
      unitOfWork: OrganizationDeletionsUnitOfWork,
      clock: Clock,
    ): ApplyOrganizationDeletionScheduled =>
      new ApplyOrganizationDeletionScheduled(unitOfWork, clock),
  },
  {
    provide: ApplyOrganizationDeletionCancelled,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationDeletionsUnitOfWork): ApplyOrganizationDeletionCancelled =>
      new ApplyOrganizationDeletionCancelled(unitOfWork),
  },
  {
    provide: ApplyOrganizationDeleted,
    inject: [UNIT_OF_WORK, RecordDeletedOrganization, CLOCK],
    useFactory: (
      unitOfWork: OrganizationDeletionsUnitOfWork,
      record: RecordDeletedOrganization,
      clock: Clock,
    ): ApplyOrganizationDeleted => {
      const tombstones: MembershipTombstones = {
        record: (organizationId: string, deletedAt: Date): Promise<void> =>
          record.execute({ organizationId, deletedAt }),
      };
      return new ApplyOrganizationDeleted(unitOfWork, tombstones, clock);
    },
  },
  {
    provide: ORGANIZATION_SESSIONS,
    inject: [ClearOrganizationSessions, EndOrganizationSessions],
    useFactory: (
      clear: ClearOrganizationSessions,
      end: EndOrganizationSessions,
    ): OrganizationSessions => ({
      clearBatch: (organizationId: string, deletionId: string, limit: number): Promise<number> =>
        clear.execute({ organizationId, deletionId, limit }),
      endBatch: (organizationId: string, limit: number): Promise<number> =>
        end.execute({ organizationId, limit }),
    }),
  },
  {
    provide: ClearScheduledOrganizationSessions,
    inject: [UNIT_OF_WORK, ORGANIZATION_SESSIONS, CLOCK, CONTEXTS],
    useFactory: (
      unitOfWork: OrganizationDeletionsUnitOfWork,
      sessions: OrganizationSessions,
      clock: Clock,
      contexts: OrganizationContexts,
    ): ClearScheduledOrganizationSessions =>
      new ClearScheduledOrganizationSessions(unitOfWork, sessions, clock, contexts),
  },
  {
    provide: EraseDeletedOrganization,
    inject: [
      UNIT_OF_WORK,
      ORGANIZATION_SESSIONS,
      EraseOrganizationApiTokens,
      EraseOrganizationSessionData,
      EraseOrganizationSamlData,
      EraseOrganizationMemberships,
      CLOCK,
      CONTEXTS,
    ],
    useFactory: (
      unitOfWork: OrganizationDeletionsUnitOfWork,
      sessions: OrganizationSessions,
      apiTokens: EraseOrganizationApiTokens,
      sessionData: EraseOrganizationSessionData,
      samlData: EraseOrganizationSamlData,
      memberships: EraseOrganizationMemberships,
      clock: Clock,
      contexts: OrganizationContexts,
    ): EraseDeletedOrganization => {
      const erasers: readonly OrganizationDataEraser[] = [
        apiTokens,
        sessionData,
        samlData,
        memberships,
      ].map((operation): OrganizationDataEraser => ({
        eraseBatch: (organizationId: string, limit: number): Promise<number> =>
          operation.execute({ organizationId, limit }),
      }));
      return new EraseDeletedOrganization(unitOfWork, sessions, erasers, clock, contexts);
    },
  },
  {
    provide: RecoverDeletedOrganizations,
    inject: [
      DELETED_ORGANIZATIONS,
      RECOVERY_UNIT_OF_WORK,
      ApplyOrganizationDeleted,
      UNIT_OF_WORK,
      CONTEXTS,
      CLOCK,
    ],
    useFactory: (
      exported: DeletedOrganizations,
      recovery: DeletionRecoveryUnitOfWork,
      applyDeleted: ApplyOrganizationDeleted,
      unitOfWork: OrganizationDeletionsUnitOfWork,
      contexts: OrganizationContexts,
      clock: Clock,
    ): RecoverDeletedOrganizations =>
      new RecoverDeletedOrganizations(
        exported,
        recovery,
        applyDeleted,
        unitOfWork,
        contexts,
        clock,
      ),
  },
  {
    provide: OrganizationDeletionEventsHandler,
    inject: [
      EventConsumers,
      ApplyOrganizationDeletionScheduled,
      ApplyOrganizationDeletionCancelled,
      ApplyOrganizationDeleted,
      REDELIVERY,
      CONFIG,
    ],
    useFactory: (
      consumers: EventConsumers,
      applyScheduled: ApplyOrganizationDeletionScheduled,
      applyCancelled: ApplyOrganizationDeletionCancelled,
      applyDeleted: ApplyOrganizationDeleted,
      redelivery: EventRedelivery,
      config: AppConfig,
    ): OrganizationDeletionEventsHandler =>
      new OrganizationDeletionEventsHandler(
        consumers,
        applyScheduled,
        applyCancelled,
        applyDeleted,
        redelivery,
        config.IDENTITY_ORGANIZATION_DELETION_ENABLED,
      ),
  },
  {
    provide: OrganizationDeletionJobsHandler,
    inject: [
      JobScheduler,
      JobWorkerRegistry,
      StartDeletionRecovery,
      ClearScheduledOrganizationSessions,
      EraseDeletedOrganization,
      RecoverDeletedOrganizations,
      CONFIG,
    ],
    useFactory: (
      scheduler: JobScheduler,
      workers: JobWorkerRegistry,
      startRecovery: StartDeletionRecovery,
      clearSessions: ClearScheduledOrganizationSessions,
      erase: EraseDeletedOrganization,
      recover: RecoverDeletedOrganizations,
      config: AppConfig,
    ): OrganizationDeletionJobsHandler =>
      new OrganizationDeletionJobsHandler(
        scheduler,
        workers,
        startRecovery,
        clearSessions,
        erase,
        recover,
        ORGANIZATION_SESSION_CLEARANCE_QUEUE,
        ORGANIZATION_ERASURE_QUEUE,
        ORGANIZATION_DELETION_RECOVERY_QUEUE,
        ORGANIZATION_DELETION_RECOVERY_CRON,
        config.IDENTITY_ORGANIZATION_DELETION_ENABLED,
      ),
  },
];

/**
 * Class OrganizationDeletionsModule
 *
 * @description
 * Composition root of the deletion of an organization as identity-service follows it (see its
 * `MODULE.md`): the consumers of `organization.deletion-scheduled.v1`,
 * `organization.deletion-cancelled.v1` and `organization.deleted.v1`, the clearing of the session
 * contexts, the erasure of the data of an organization deleted for good and the recovery of missed
 * deletions. It owns no route and exports nothing.
 */
@Module({
  imports: [MembershipsModule, SessionsModule, ApiTokensModule, AccountsModule],
  providers,
})
export class OrganizationDeletionsModule {}
