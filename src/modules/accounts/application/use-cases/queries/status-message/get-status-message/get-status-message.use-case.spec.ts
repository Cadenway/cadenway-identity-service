import { describe, expect, it, vi } from 'vitest';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { StatusMessageStore } from '../../../../ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { GetStatusMessage } from './get-status-message.use-case.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** "En réunion" until the end of the Sprint 14 review. */
const IN_REVIEW: StatusMessage = StatusMessage.of({
  icon: 'users',
  text: 'En réunion',
  clearAfter: '1-hour',
  clearsAt: new Date('2026-11-24T10:00:00Z'),
});

/** Builds a read-only store whose account row holds a status message, at a service clock. */
function readerOf(statusMessage: AccountStatusMessage | null, now: Date) {
  const find = vi.fn().mockResolvedValue(statusMessage);
  const store = { find } as unknown as StatusMessageStore;
  const run = vi.fn(
    (operation: (store: StatusMessageStore) => Promise<unknown>): Promise<unknown> =>
      operation(store),
  );
  const work = { run } as unknown as StatusMessageUnitOfWork;
  return { find, run, useCase: new GetStatusMessage(work, () => now) };
}

describe('GetStatusMessage', () => {
  it('reads the current message in a read-only transaction', async () => {
    const { find, run, useCase } = readerOf(
      AccountStatusMessage.restore({
        userId: CAMILLE_ID,
        timeZone: 'Europe/Paris',
        message: IN_REVIEW,
        version: 4,
      }),
      new Date('2026-11-24T09:59:59Z'),
    );

    expect(await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID })).toEqual({
      statusMessage: {
        icon: 'users',
        text: 'En réunion',
        clearAfter: '1-hour',
        clearsAt: new Date('2026-11-24T10:00:00Z'),
      },
      version: 4,
    });
    expect(find).toHaveBeenCalledWith(CAMILLE_ID);
    expect(run).toHaveBeenCalledWith(expect.any(Function), { readOnly: true });
  });

  it('answers null from the clearsAt instant on, with the same version', async () => {
    const { useCase } = readerOf(
      AccountStatusMessage.restore({
        userId: CAMILLE_ID,
        timeZone: 'Europe/Paris',
        message: IN_REVIEW,
        version: 4,
      }),
      new Date('2026-11-24T10:00:00Z'),
    );

    expect(await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID })).toEqual({
      statusMessage: null,
      version: 4,
    });
  });

  it('answers null at version 0 for an account that never set one', async () => {
    const { useCase } = readerOf(
      AccountStatusMessage.restore({
        userId: CAMILLE_ID,
        timeZone: 'Europe/Paris',
        message: null,
        version: 0,
      }),
      new Date('2026-11-24T09:00:00Z'),
    );

    expect(await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID })).toEqual({
      statusMessage: null,
      version: 0,
    });
  });

  it('answers user.not-found for another account without reading it', async () => {
    const { find, useCase } = readerOf(null, new Date('2026-11-24T09:00:00Z'));

    await expect(
      useCase.execute({ actorUserId: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31', userId: CAMILLE_ID }),
    ).rejects.toThrow(AccountRefusal);
    expect(find).not.toHaveBeenCalled();
  });

  it('answers null with the same version when clearsAt passes before the answer', async () => {
    let clock: Date = new Date('2026-11-24T09:59:59.500Z');
    const store = {
      find: vi.fn().mockResolvedValue(
        AccountStatusMessage.restore({
          userId: CAMILLE_ID,
          timeZone: 'Europe/Paris',
          message: IN_REVIEW,
          version: 4,
        }),
      ),
    } as unknown as StatusMessageStore;
    const work: StatusMessageUnitOfWork = {
      run: async (operation) => {
        const result = await operation(store);
        clock = new Date('2026-11-24T10:00:00.500Z');
        return result;
      },
    };

    expect(
      await new GetStatusMessage(work, () => clock).execute({
        actorUserId: CAMILLE_ID,
        userId: CAMILLE_ID,
      }),
    ).toEqual({ statusMessage: null, version: 4 });
  });

  it('answers user.not-found for an unknown account', async () => {
    const { useCase } = readerOf(null, new Date('2026-11-24T09:00:00Z'));

    await expect(useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID })).rejects.toEqual(
      new AccountRefusal({ reason: 'user-not-found' }),
    );
  });
});
