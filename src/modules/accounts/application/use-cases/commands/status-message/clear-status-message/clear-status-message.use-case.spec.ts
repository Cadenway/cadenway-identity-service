import { describe, expect, it, vi } from 'vitest';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { StatusMessageStore } from '../../../../ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { ClearStatusMessage } from './clear-status-message.use-case.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** The account of Inès Robert, of the same organization. */
const INES_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** The service clock of the specs. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

/** "En réunion" until 10:00Z. */
const IN_A_MEETING: StatusMessage = StatusMessage.of({
  icon: 'users',
  text: 'En réunion',
  clearAfter: '1-hour',
  clearsAt: new Date('2026-11-24T10:00:00Z'),
});

/** Builds a store whose account row holds a status message, recording each call. */
function storeWith(statusMessage: AccountStatusMessage | null, now: Date = NOW) {
  const mocks = {
    lock: vi.fn().mockResolvedValue(statusMessage),
    find: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
    appendChanged: vi.fn().mockResolvedValue(undefined),
  };
  const store = mocks as unknown as StatusMessageStore;
  const work: StatusMessageUnitOfWork = { run: (operation) => operation(store) };
  return { mocks, useCase: new ClearStatusMessage(work, () => now) };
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

describe('ClearStatusMessage', () => {
  it('clears the current message with the next version, then appends a null event', async () => {
    const { mocks, useCase } = storeWith(camille(IN_A_MEETING, 3));

    const output = await useCase.execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      expectedVersion: '3',
    });

    expect(output).toEqual({ version: 4 });
    const [, next] = mocks.save.mock.calls[0] as [AccountStatusMessage, AccountStatusMessage];
    expect(next.version).toBe(4);
    expect(next.stored).toBeNull();
    expect(mocks.appendChanged).toHaveBeenCalledWith({
      userId: CAMILLE_ID,
      version: 4,
      statusMessage: null,
    });
  });

  it('answers the same version without writing or emitting when there is no message', async () => {
    const { mocks, useCase } = storeWith(camille(null, 0));

    expect(await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID })).toEqual({
      version: 0,
    });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('answers the same version without writing or emitting once the message expired', async () => {
    const { mocks, useCase } = storeWith(
      camille(IN_A_MEETING, 5),
      new Date('2026-11-24T10:00:00Z'),
    );

    expect(
      await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID, expectedVersion: '5' }),
    ).toEqual({ version: 5 });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('refuses another If-Match version with the current one, removing nothing', async () => {
    const { mocks, useCase } = storeWith(camille(IN_A_MEETING, 3));

    const refused: unknown = await useCase
      .execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID, expectedVersion: '2' })
      .catch((error: unknown) => error);

    expect((refused as AccountRefusal).refusal).toEqual({
      reason: 'version-mismatch',
      version: 3,
    });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('answers user.not-found for another account and an unknown one', async () => {
    const other = storeWith(camille(IN_A_MEETING, 1));
    const unknown = storeWith(null);

    for (const { useCase, actor } of [
      { useCase: other.useCase, actor: INES_ID },
      { useCase: unknown.useCase, actor: CAMILLE_ID },
    ]) {
      const refused: unknown = await useCase
        .execute({ actorUserId: actor, userId: CAMILLE_ID })
        .catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(AccountRefusal);
      expect((refused as AccountRefusal).refusal).toEqual({ reason: 'user-not-found' });
    }
    expect(other.mocks.lock).not.toHaveBeenCalled();
  });

  it('reads the clock after the lock: a clearing that waited past the expiry emits nothing', async () => {
    let clock: Date = new Date('2026-11-24T09:59:59Z');
    const mocks = {
      lock: vi.fn(async (): Promise<AccountStatusMessage> => {
        await Promise.resolve();
        clock = new Date('2026-11-24T10:00:01Z');
        return camille(IN_A_MEETING, 3);
      }),
      find: vi.fn(),
      save: vi.fn().mockResolvedValue(undefined),
      appendChanged: vi.fn().mockResolvedValue(undefined),
    };
    const store = mocks as unknown as StatusMessageStore;
    const work: StatusMessageUnitOfWork = { run: (operation) => operation(store) };

    const output = await new ClearStatusMessage(work, () => clock).execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      expectedVersion: '3',
    });

    expect(output).toEqual({ version: 3 });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });
});
