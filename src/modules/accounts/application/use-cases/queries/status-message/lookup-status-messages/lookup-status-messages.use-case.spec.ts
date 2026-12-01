import { describe, expect, it, vi } from 'vitest';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import type { StatusMessageStore } from '../../../../ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { LookupStatusMessages } from './lookup-status-messages.use-case.js';

/** Camille Martin (CM), of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** Inès Robert (IR), of Atelier Nord. */
const INES_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** Hugo Dupont (HD), of Atelier Nord. */
const HUGO_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b32';

/** "En réunion" until the end of the Sprint 14 review. */
const IN_REVIEW: StatusMessage = StatusMessage.of({
  icon: 'users',
  text: 'En réunion',
  clearAfter: '1-hour',
  clearsAt: new Date('2026-11-24T10:00:00Z'),
});

/** "Concentration", which never clears. */
const FOCUSED: StatusMessage = StatusMessage.of({
  icon: 'headphones',
  text: 'Concentration',
  clearAfter: 'never',
  clearsAt: null,
});

/** Camille's account at version 4, with "En réunion". */
const CAMILLE: AccountStatusMessage = AccountStatusMessage.restore({
  userId: CAMILLE_ID,
  timeZone: 'Europe/Paris',
  message: IN_REVIEW,
  version: 4,
});

/** Inès's account, which never set a message. */
const INES: AccountStatusMessage = AccountStatusMessage.restore({
  userId: INES_ID,
  timeZone: 'America/Montreal',
  message: null,
  version: 0,
});

/** Builds a read-only store holding some accounts, at a service clock. */
function readerOf(accounts: readonly AccountStatusMessage[], now: Date) {
  const findMany = vi.fn((userIds: readonly string[]): Promise<readonly AccountStatusMessage[]> =>
    Promise.resolve(accounts.filter(({ userId }) => userIds.includes(userId))),
  );
  const store = { findMany } as unknown as StatusMessageStore;
  const run = vi.fn(
    (operation: (store: StatusMessageStore) => Promise<unknown>): Promise<unknown> =>
      operation(store),
  );
  const work = { run } as unknown as StatusMessageUnitOfWork;
  return { findMany, run, useCase: new LookupStatusMessages(work, () => now) };
}

describe('LookupStatusMessages', () => {
  it('reads every account in one statement of a read-only transaction', async () => {
    const { findMany, run, useCase } = readerOf([CAMILLE, INES], new Date('2026-11-24T09:00:00Z'));

    const output = await useCase.execute({ userIds: [CAMILLE_ID, INES_ID] });

    expect(output.items).toEqual([
      {
        userId: CAMILLE_ID,
        statusMessage: {
          icon: 'users',
          text: 'En réunion',
          clearAfter: '1-hour',
          clearsAt: new Date('2026-11-24T10:00:00Z'),
        },
        version: 4,
      },
      { userId: INES_ID, statusMessage: null, version: 0 },
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith([CAMILLE_ID, INES_ID]);
    expect(run).toHaveBeenCalledWith(expect.any(Function), { readOnly: true });
  });

  it('answers an empty list without opening a transaction', async () => {
    const { run, useCase } = readerOf([CAMILLE], new Date('2026-11-24T09:00:00Z'));

    expect(await useCase.execute({ userIds: [] })).toEqual({ items: [] });
    expect(run).not.toHaveBeenCalled();
  });

  it('reads repeated and case-equivalent ids once, lowercase', async () => {
    const { findMany, useCase } = readerOf([CAMILLE], new Date('2026-11-24T09:00:00Z'));

    const output = await useCase.execute({
      userIds: [CAMILLE_ID, CAMILLE_ID.toUpperCase(), CAMILLE_ID],
    });

    expect(findMany).toHaveBeenCalledWith([CAMILLE_ID]);
    expect(output.items).toHaveLength(1);
    expect(output.items[0]?.userId).toBe(CAMILLE_ID);
  });

  it('omits an unknown account', async () => {
    const { useCase } = readerOf([INES], new Date('2026-11-24T09:00:00Z'));

    expect(await useCase.execute({ userIds: [HUGO_ID, INES_ID] })).toEqual({
      items: [{ userId: INES_ID, statusMessage: null, version: 0 }],
    });
  });

  it('answers null from the clearsAt instant on, with the same version', async () => {
    const hugo = AccountStatusMessage.restore({
      userId: HUGO_ID,
      timeZone: 'Europe/Paris',
      message: FOCUSED,
      version: 2,
    });
    const { useCase } = readerOf([CAMILLE, hugo], new Date('2026-11-24T10:00:00Z'));

    expect(await useCase.execute({ userIds: [CAMILLE_ID, HUGO_ID] })).toEqual({
      items: [
        { userId: CAMILLE_ID, statusMessage: null, version: 4 },
        {
          userId: HUGO_ID,
          statusMessage: {
            icon: 'headphones',
            text: 'Concentration',
            clearAfter: 'never',
            clearsAt: null,
          },
          version: 2,
        },
      ],
    });
  });

  it('answers an unreadable stored message as null with its version', async () => {
    const hugo = AccountStatusMessage.restore({
      userId: HUGO_ID,
      timeZone: 'Europe/Paris',
      message: null,
      unreadable: true,
      version: 1,
    });
    const { useCase } = readerOf([hugo], new Date('2026-11-24T09:00:00Z'));

    expect(await useCase.execute({ userIds: [HUGO_ID] })).toEqual({
      items: [{ userId: HUGO_ID, statusMessage: null, version: 1 }],
    });
  });

  it('reads the clock after the transaction, so a message cleared meanwhile is null', async () => {
    let clock: Date = new Date('2026-11-24T09:59:59.500Z');
    const store = {
      findMany: vi.fn().mockResolvedValue([CAMILLE]),
    } as unknown as StatusMessageStore;
    const work: StatusMessageUnitOfWork = {
      run: async (operation) => {
        const result = await operation(store);
        clock = new Date('2026-11-24T10:00:00.500Z');
        return result;
      },
    };

    expect(
      await new LookupStatusMessages(work, () => clock).execute({ userIds: [CAMILLE_ID] }),
    ).toEqual({ items: [{ userId: CAMILLE_ID, statusMessage: null, version: 4 }] });
  });
});
