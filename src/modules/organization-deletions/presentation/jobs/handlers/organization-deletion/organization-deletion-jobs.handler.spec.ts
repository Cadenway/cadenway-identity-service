import type { Job, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { describe, expect, it, vi } from 'vitest';

import type { ClearScheduledOrganizationSessions } from '../../../../application/use-cases/commands/organization-deletion/clear-scheduled-organization-sessions/clear-scheduled-organization-sessions.use-case.js';
import type { EraseDeletedOrganization } from '../../../../application/use-cases/commands/organization-deletion/erase-deleted-organization/erase-deleted-organization.use-case.js';
import type { RecoverDeletedOrganizations } from '../../../../application/use-cases/commands/organization-deletion/recover-deleted-organizations/recover-deleted-organizations.use-case.js';
import type { StartDeletionRecovery } from '../../../../application/use-cases/commands/organization-deletion/start-deletion-recovery/start-deletion-recovery.use-case.js';
import { OrganizationDeletionJobsHandler } from './organization-deletion-jobs.handler.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const DELETION = '019a7a10-2b3c-7d4e-8f5a-6b7c8d9e0f11';

/** Registers the handler with the flag and returns its workers by queue and its use cases. */
async function registered(enabled: boolean) {
  const workers = new Map<string, (job: Job) => Promise<void>>();
  const clear = vi.fn().mockResolvedValue(0);
  const erase = vi.fn().mockResolvedValue(true);
  const recover = vi
    .fn()
    .mockResolvedValue({ resumed: 0, clearancesResumed: 0, read: 0, scanned: 0, restarted: false });
  const handler = new OrganizationDeletionJobsHandler(
    {
      schedule: vi.fn().mockResolvedValue(undefined),
      unschedule: vi.fn().mockResolvedValue(undefined),
    },
    {
      work: (queue: string, work: (job: Job) => Promise<void>): Promise<void> => {
        workers.set(queue, work);
        return Promise.resolve();
      },
    } as unknown as JobWorkerRegistry,
    { execute: vi.fn().mockResolvedValue(undefined) } as unknown as StartDeletionRecovery,
    { execute: clear } as unknown as ClearScheduledOrganizationSessions,
    { execute: erase } as unknown as EraseDeletedOrganization,
    { execute: recover } as unknown as RecoverDeletedOrganizations,
    'organization.session-clearance',
    'organization.erasure',
    'organization.deletion-recovery',
    '*/10 * * * *',
    enabled,
  );
  await handler.onApplicationBootstrap();
  return { workers, clear, erase, recover };
}

/** A job of a queue. */
function job(queue: string, organizationId: string | null, payload: unknown): Job {
  return {
    id: '019a7a10-0000-7000-8000-000000000001',
    queue,
    organizationId,
    payload,
    attempt: 1,
    signal: new AbortController().signal,
  };
}

describe('OrganizationDeletionJobsHandler', () => {
  it('completes queued clearance and recovery jobs without work while the flag is off, and still erases', async () => {
    const { workers, clear, erase, recover } = await registered(false);

    await workers.get('organization.session-clearance')?.(
      job('organization.session-clearance', ATELIER_NORD, { deletionId: DELETION }),
    );
    await workers.get('organization.deletion-recovery')?.(
      job('organization.deletion-recovery', null, null),
    );
    await workers.get('organization.erasure')?.(job('organization.erasure', ATELIER_NORD, null));

    expect(clear).not.toHaveBeenCalled();
    expect(recover).not.toHaveBeenCalled();
    expect(erase).toHaveBeenCalledOnce();
  });

  it('runs every job while the flag is on', async () => {
    const { workers, clear, recover } = await registered(true);

    await workers.get('organization.session-clearance')?.(
      job('organization.session-clearance', ATELIER_NORD, { deletionId: DELETION }),
    );
    await workers.get('organization.deletion-recovery')?.(
      job('organization.deletion-recovery', null, null),
    );

    expect(clear).toHaveBeenCalledOnce();
    expect(recover).toHaveBeenCalledOnce();
  });
});
