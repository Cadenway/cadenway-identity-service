import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { z } from 'zod';

import type { ClearScheduledOrganizationSessions } from '../../../../application/use-cases/commands/organization-deletion/clear-scheduled-organization-sessions/clear-scheduled-organization-sessions.use-case.js';
import type { EraseDeletedOrganization } from '../../../../application/use-cases/commands/organization-deletion/erase-deleted-organization/erase-deleted-organization.use-case.js';
import type { StartDeletionRecovery } from '../../../../application/use-cases/commands/organization-deletion/start-deletion-recovery/start-deletion-recovery.use-case.js';
import type { RecoverDeletedOrganizations } from '../../../../application/use-cases/commands/organization-deletion/recover-deleted-organizations/recover-deleted-organizations.use-case.js';

const clearancePayload = z.object({ deletionId: z.uuid() }).strict();

/**
 * Registers the workers of the deletion of an organization and the schedule of its recovery. The
 * clearance and erasure jobs are enqueued by this module in the tenant transaction of their
 * organization: a job without one is refused. The three workers are always registered. The
 * recovery is scheduled, and enqueued once at start-up, only while
 * `IDENTITY_ORGANIZATION_DELETION_ENABLED` is on, and unscheduled otherwise; a clearance or a
 * recovery job still queued while the flag is off completes without doing anything, while an
 * erasure job runs whatever the flag, since it acts only on an organization whose tombstone was
 * recorded. Logs counts only.
 */
export class OrganizationDeletionJobsHandler implements OnApplicationBootstrap {
  // #region Properties
  /** Logs counts, never an organization name. */
  private readonly logger = new Logger(OrganizationDeletionJobsHandler.name);
  // #endregion

  // #region Constructor
  /** Binds the runtime, the use cases, the declared queues, the cron and the flag. */
  public constructor(
    private readonly scheduler: JobScheduler,
    private readonly workers: JobWorkerRegistry,
    private readonly startRecovery: StartDeletionRecovery,
    private readonly clearSessions: ClearScheduledOrganizationSessions,
    private readonly erase: EraseDeletedOrganization,
    private readonly recover: RecoverDeletedOrganizations,
    private readonly sessionClearanceQueue: string,
    private readonly erasureQueue: string,
    private readonly recoveryQueue: string,
    private readonly recoveryCron: string,
    private readonly enabled: boolean,
  ) {}
  // #endregion

  // #region Methods
  /** Registers the workers, then the recovery schedule when enabled. */
  public async onApplicationBootstrap(): Promise<void> {
    await this.workers.work(this.sessionClearanceQueue, (job: Job) => this.handleClearance(job));
    await this.workers.work(this.erasureQueue, (job: Job) => this.handleErasure(job));
    await this.workers.work(this.recoveryQueue, (job: Job) => this.handleRecovery(job));
    if (!this.enabled) {
      await this.scheduler.unschedule(this.recoveryQueue);
      return;
    }
    await this.scheduler.schedule(this.recoveryQueue, this.recoveryCron, {
      timeZone: 'UTC',
    });
    await this.startRecovery.execute();
  }

  /** Carries out the clearance of the deletion of the job, keyed by its `deletionId`. */
  private async handleClearance(job: Job): Promise<void> {
    const organizationId = job.organizationId;
    const payload = clearancePayload.safeParse(job.payload);
    if (organizationId === null || !payload.success) {
      throw new Error('A session clearance requires an organization job with its deletion.');
    }
    if (!this.enabled) {
      return;
    }
    const cleared = await this.clearSessions.execute(
      { organizationId, deletionId: payload.data.deletionId },
      job.signal,
    );
    if (cleared > 0) {
      this.logger.log({ cleared }, 'session contexts of a deleting organization cleared');
    }
  }

  /** Erases the data of the organization of the job. */
  private async handleErasure(job: Job): Promise<void> {
    const organizationId = job.organizationId;
    if (organizationId === null || job.payload !== null) {
      throw new Error('An erasure requires an organization job without a payload.');
    }
    const erased = await this.erase.execute({ organizationId }, job.signal);
    if (erased) {
      this.logger.log('data of a deleted organization erased');
    }
  }

  /** Runs one recovery. */
  private async handleRecovery(job: Job): Promise<void> {
    if (job.organizationId !== null || job.payload !== null) {
      throw new Error('The recovery requires a system job without a payload.');
    }
    if (!this.enabled) {
      return;
    }
    const { read, scanned, resumed, restarted } = await this.recover.execute(job.signal);
    if (restarted) {
      this.logger.warn(
        { read },
        'the export of deleted organizations refused the stored cursor: read again from the start',
      );
    }
    if (read > 0 || scanned > 0 || resumed > 0) {
      this.logger.log({ read, scanned, resumed }, 'deleted organizations recovered');
    }
  }
  // #endregion
}
