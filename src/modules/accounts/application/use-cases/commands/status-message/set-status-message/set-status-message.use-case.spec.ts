import { describe, expect, it, vi } from 'vitest';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { StatusMessageStore } from '../../../../ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { SetStatusMessage } from './set-status-message.use-case.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** The account of Inès Robert, of the same organization. */
const INES_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** The service clock of the specs. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

/** "Télétravail" for the rest of the day in Paris, saved at `NOW`. */
const REMOTE_TODAY: StatusMessage = StatusMessage.of({
  icon: 'house',
  text: 'Télétravail',
  clearAfter: 'today',
  clearsAt: new Date('2026-11-24T23:00:00Z'),
});

/** Builds a store whose account row holds a status message, recording each call. */
function storeWith(statusMessage: AccountStatusMessage | null) {
  const mocks = {
    lock: vi.fn().mockResolvedValue(statusMessage),
    find: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
    appendChanged: vi.fn().mockResolvedValue(undefined),
  };
  const store = mocks as unknown as StatusMessageStore;
  const work: StatusMessageUnitOfWork = { run: (operation) => operation(store) };
  return { mocks, useCase: new SetStatusMessage(work, () => NOW) };
}

/** The status message of Camille's account, in Europe/Paris, at a version. */
function camille(message: StatusMessage | null, version: number): AccountStatusMessage {
  return AccountStatusMessage.restore({
    userId: CAMILLE_ID,
    timeZone: 'Europe/Paris',
    message,
    version,
  });
}

describe('SetStatusMessage', () => {
  it('stores the trimmed message with clearsAt from the clock and the next version, then appends its event', async () => {
    const { mocks, useCase } = storeWith(camille(null, 0));

    const output = await useCase.execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID.toUpperCase(),
      icon: 'users',
      text: '  En réunion ',
      clearAfter: '1-hour',
    });

    expect(output).toEqual({
      statusMessage: {
        icon: 'users',
        text: 'En réunion',
        clearAfter: '1-hour',
        clearsAt: new Date('2026-11-24T10:00:00Z'),
      },
      version: 1,
    });
    expect(mocks.lock).toHaveBeenCalledWith(CAMILLE_ID);
    expect(mocks.save).toHaveBeenCalledOnce();
    const [previous, next] = mocks.save.mock.calls[0] as [
      AccountStatusMessage,
      AccountStatusMessage,
    ];
    expect(previous.version).toBe(0);
    expect(next.version).toBe(1);
    expect(mocks.appendChanged).toHaveBeenCalledWith({
      userId: CAMILLE_ID,
      version: 1,
      statusMessage: output.statusMessage,
    });
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.appendChanged.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('answers a save equal to the current message with the same version, without writing or emitting', async () => {
    const { mocks, useCase } = storeWith(camille(REMOTE_TODAY, 2));

    const output = await useCase.execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      icon: 'house',
      text: 'Télétravail ',
      clearAfter: 'today',
      expectedVersion: '2',
    });

    expect(output).toEqual({ statusMessage: REMOTE_TODAY.snapshot, version: 2 });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('accepts the If-Match version and refuses another one before anything is written', async () => {
    const { mocks, useCase } = storeWith(camille(REMOTE_TODAY, 2));

    const refused: unknown = await useCase
      .execute({
        actorUserId: CAMILLE_ID,
        userId: CAMILLE_ID,
        icon: 'house',
        text: 'Télétravail',
        clearAfter: 'today',
        expectedVersion: '1',
      })
      .catch((error: unknown) => error);

    expect(refused).toEqual(new AccountRefusal({ reason: 'version-mismatch', version: 2 }));
    expect((refused as AccountRefusal).refusal).toEqual({
      reason: 'version-mismatch',
      version: 2,
    });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('matches an If-Match read before the expiry, which does not move the version', async () => {
    const expired: StatusMessage = StatusMessage.of({
      icon: 'coffee',
      text: 'Pause',
      clearAfter: '30-minutes',
      clearsAt: new Date('2026-11-24T08:30:00Z'),
    });
    const { mocks, useCase } = storeWith(camille(expired, 7));

    const output = await useCase.execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      icon: 'coffee',
      text: 'Pause',
      clearAfter: '30-minutes',
      expectedVersion: '7',
    });

    expect(output.version).toBe(8);
    expect(output.statusMessage?.clearsAt).toEqual(new Date('2026-11-24T09:30:00Z'));
    expect(mocks.appendChanged).toHaveBeenCalledOnce();
  });

  it('answers user.not-found for another account, without a lock', async () => {
    const { mocks, useCase } = storeWith(camille(null, 0));

    const refused: unknown = await useCase
      .execute({
        actorUserId: INES_ID,
        userId: CAMILLE_ID,
        icon: 'coffee',
        text: 'Pause',
        clearAfter: 'never',
        expectedVersion: '0',
      })
      .catch((error: unknown) => error);

    expect(refused).toEqual(new AccountRefusal({ reason: 'user-not-found' }));
    expect((refused as AccountRefusal).refusal).toEqual({ reason: 'user-not-found' });
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it('answers user.not-found for an unknown account', async () => {
    const { mocks, useCase } = storeWith(null);

    const refused: unknown = await useCase
      .execute({
        actorUserId: CAMILLE_ID,
        userId: CAMILLE_ID,
        icon: 'chat',
        text: 'Disponible',
        clearAfter: 'never',
      })
      .catch((error: unknown) => error);

    expect((refused as AccountRefusal).refusal).toEqual({ reason: 'user-not-found' });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('refuses a well-formed If-Match beyond the safe integers as another version', async () => {
    const { mocks, useCase } = storeWith(camille(REMOTE_TODAY, 2));

    const refused: unknown = await useCase
      .execute({
        actorUserId: CAMILLE_ID,
        userId: CAMILLE_ID,
        icon: 'house',
        text: 'Télétravail',
        clearAfter: 'today',
        expectedVersion: '9007199254740993',
      })
      .catch((error: unknown) => error);

    expect((refused as AccountRefusal).refusal).toEqual({
      reason: 'version-mismatch',
      version: 2,
    });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('reads the clock after the lock: a save of today that waited across local midnight clears at the next one', async () => {
    let clock: Date = new Date('2026-11-24T22:59:59Z');
    const now = vi.fn((): Date => clock);
    const mocks = {
      lock: vi.fn(async (): Promise<AccountStatusMessage> => {
        await Promise.resolve();
        clock = new Date('2026-11-24T23:00:01Z');
        return camille(null, 0);
      }),
      find: vi.fn(),
      save: vi.fn().mockResolvedValue(undefined),
      appendChanged: vi.fn().mockResolvedValue(undefined),
    };
    const store = mocks as unknown as StatusMessageStore;
    const work: StatusMessageUnitOfWork = { run: (operation) => operation(store) };

    const output = await new SetStatusMessage(work, now).execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      icon: 'house',
      text: 'Télétravail',
      clearAfter: 'today',
    });

    expect(output.statusMessage?.clearsAt).toEqual(new Date('2026-11-25T23:00:00Z'));
    expect(now).toHaveBeenCalledTimes(2);
    expect(now.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.lock.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('reads the clock once per transaction attempt, and once more for the answer', async () => {
    const now = vi.fn((): Date => NOW);
    const store = {
      lock: vi.fn().mockResolvedValue(camille(null, 0)),
      find: vi.fn(),
      save: vi.fn().mockResolvedValue(undefined),
      appendChanged: vi.fn().mockResolvedValue(undefined),
    } as unknown as StatusMessageStore;
    const work: StatusMessageUnitOfWork = {
      run: async (operation) => {
        await operation(store).catch(() => undefined);
        return operation(store);
      },
    };

    await new SetStatusMessage(work, now).execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      icon: 'chat',
      text: 'Disponible',
      clearAfter: 'never',
    });

    expect(now).toHaveBeenCalledTimes(3);
  });

  it('answers null with the version of the save when clearsAt passes before the answer', async () => {
    let clock: Date = new Date('2026-11-24T22:59:59.500Z');
    const mocks = {
      lock: vi.fn().mockResolvedValue(camille(null, 0)),
      find: vi.fn(),
      save: vi.fn().mockResolvedValue(undefined),
      appendChanged: vi.fn().mockResolvedValue(undefined),
    };
    const store = mocks as unknown as StatusMessageStore;
    const work: StatusMessageUnitOfWork = {
      run: async (operation) => {
        const result = await operation(store);
        clock = new Date('2026-11-24T23:00:00.500Z');
        return result;
      },
    };

    const output = await new SetStatusMessage(work, () => clock).execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      icon: 'house',
      text: 'Télétravail',
      clearAfter: 'today',
    });

    expect(output).toEqual({ statusMessage: null, version: 1 });
    expect(mocks.appendChanged).toHaveBeenCalledWith({
      userId: CAMILLE_ID,
      version: 1,
      statusMessage: {
        icon: 'house',
        text: 'Télétravail',
        clearAfter: 'today',
        clearsAt: new Date('2026-11-24T23:00:00Z'),
      },
    });
  });
});
