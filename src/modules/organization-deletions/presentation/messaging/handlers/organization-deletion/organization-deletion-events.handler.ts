import { eventSchemas } from '@cadenway/contracts/events/organization-service';
import type {
  OrganizationDeletedV1,
  OrganizationDeletionCancelledV1,
  OrganizationDeletionScheduledV1,
} from '@cadenway/contracts/events/organization-service';
import type { EventConsumers, EventRedelivery } from '@cadenway/nest-messaging';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { ApplyOrganizationDeleted } from '../../../../application/use-cases/commands/organization-deletion/apply-organization-deleted/apply-organization-deleted.use-case.js';
import type { ApplyOrganizationDeletionCancelled } from '../../../../application/use-cases/commands/organization-deletion/apply-organization-deletion-cancelled/apply-organization-deletion-cancelled.use-case.js';
import type { ApplyOrganizationDeletionScheduled } from '../../../../application/use-cases/commands/organization-deletion/apply-organization-deletion-scheduled/apply-organization-deletion-scheduled.use-case.js';

/**
 * Subscribes to the deletion of an organization (`asyncapi/organization-service.yaml`), one durable
 * consumer of `EVENTS` per event, each filtered on its subject:
 * `identity-service__apply-organization-deletion-scheduled`,
 * `identity-service__apply-organization-deletion-cancelled` and
 * `identity-service__apply-organization-deleted`. Registered only while
 * `IDENTITY_ORGANIZATION_DELETION_ENABLED` is on. They start with `deliverPolicy: 'all'`. The
 * deduplicator of the kit runs each delivery in the tenant transaction of the organization of its
 * envelope and records its event id there; the use cases order the three subjects by
 * `deletionSequence`, never by the version of the organization. A failure is retried on the long
 * schedule the module gives them, then kept as a dead letter; the recovery from the export of
 * organization-service makes up a final deletion given up.
 */
export class OrganizationDeletionEventsHandler implements OnApplicationBootstrap {
  // #region Constructor
  /** Binds the consumers, the use cases, the schedule and the flag. */
  public constructor(
    private readonly consumers: EventConsumers,
    private readonly applyScheduled: ApplyOrganizationDeletionScheduled,
    private readonly applyCancelled: ApplyOrganizationDeletionCancelled,
    private readonly applyDeleted: ApplyOrganizationDeleted,
    private readonly redelivery: EventRedelivery,
    private readonly enabled: boolean,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Registers the three subscriptions once the application has bootstrapped, when enabled.
   *
   * @throws {Error} When the broker refuses a consumer: the start-up fails.
   */
  public async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) {
      return;
    }
    await this.consumers.subscribe({
      handler: 'apply-organization-deletion-scheduled',
      schemas: eventSchemas,
      event: 'organization.deletion-scheduled.v1',
      redelivery: this.redelivery,
      handle: (payload: OrganizationDeletionScheduledV1): Promise<void> =>
        this.applyScheduled.execute({
          organizationId: payload.organizationId,
          deletionId: payload.deletionId,
          deletionSequence: payload.deletionSequence,
        }),
    });
    await this.consumers.subscribe({
      handler: 'apply-organization-deletion-cancelled',
      schemas: eventSchemas,
      event: 'organization.deletion-cancelled.v1',
      redelivery: this.redelivery,
      handle: (payload: OrganizationDeletionCancelledV1): Promise<void> =>
        this.applyCancelled.execute({
          organizationId: payload.organizationId,
          deletionSequence: payload.deletionSequence,
        }),
    });
    await this.consumers.subscribe({
      handler: 'apply-organization-deleted',
      schemas: eventSchemas,
      event: 'organization.deleted.v1',
      redelivery: this.redelivery,
      handle: (payload: OrganizationDeletedV1): Promise<void> =>
        this.applyDeleted.execute({
          organizationId: payload.organizationId,
          deletionSequence: payload.deletionSequence,
          deletedAt: new Date(payload.occurredAt),
        }),
    });
  }
  // #endregion
}
