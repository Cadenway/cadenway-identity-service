import { describe, expect, it, vi } from 'vitest';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessageClearsAtPassedError } from '../../../../../domain/errors/status-message/status-message-clears-at-passed.error.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import { statusMessageRefusalOf } from '../../../../models/status-message/status-message-refusal.model.js';
import type { StatusMessageStore } from '../../../../ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { SetStatusMessage } from './set-status-message.use-case.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** The account of Inès Roux, of the same organization. */
const INES_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';

/** The service clock of the specs. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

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

/** The status message of Camille's account, as stored at a generation. */
function camille(message: StatusMessage | null, generation: number): AccountStatusMessage {
  return AccountStatusMessage.restore({ userId: CAMILLE_ID, message, generation });
}

describe('SetStatusMessage', () => {
  it('stores the trimmed message with the next generation, then appends its event', async () => {
    const { mocks, useCase } = storeWith(camille(null, 0));

    const output = await useCase.execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID.toUpperCase(),
      icon: 'users',
      text: '  En réunion ',
      clearsAt: new Date('2026-11-24T10:00:00Z'),
    });

    expect(output).toEqual({
      statusMessage: {
        icon: 'users',
        text: 'En réunion',
        clearsAt: new Date('2026-11-24T10:00:00Z'),
      },
    });
    expect(mocks.lock).toHaveBeenCalledWith(CAMILLE_ID);
    expect(mocks.save).toHaveBeenCalledOnce();
    const [previous, next] = mocks.save.mock.calls[0] as [
      AccountStatusMessage,
      AccountStatusMessage,
    ];
    expect(previous.generation).toBe(0);
    expect(next.generation).toBe(1);
    expect(mocks.appendChanged).toHaveBeenCalledWith({
      userId: CAMILLE_ID,
      generation: 1,
      statusMessage: output.statusMessage,
    });
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.appendChanged.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('answers a save equal to the current message without writing or emitting', async () => {
    const current: StatusMessage = StatusMessage.of({
      icon: 'house',
      text: 'Télétravail',
      clearsAt: null,
    });
    const { mocks, useCase } = storeWith(camille(current, 2));

    const output = await useCase.execute({
      actorUserId: CAMILLE_ID,
      userId: CAMILLE_ID,
      icon: 'house',
      text: 'Télétravail ',
      clearsAt: null,
    });

    expect(output).toEqual({
      statusMessage: { icon: 'house', text: 'Télétravail', clearsAt: null },
    });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('refuses a clearsAt not later than the service clock as status-message.clears-at-passed', async () => {
    const { mocks, useCase } = storeWith(camille(null, 0));

    const refused: unknown = await useCase
      .execute({
        actorUserId: CAMILLE_ID,
        userId: CAMILLE_ID,
        icon: 'coffee',
        text: 'Pause',
        clearsAt: NOW,
      })
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(StatusMessageClearsAtPassedError);
    expect(statusMessageRefusalOf(refused)).toEqual({ reason: 'clears-at-passed' });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('answers user.not-found for another account, before its clearsAt and without a lock', async () => {
    const { mocks, useCase } = storeWith(camille(null, 0));

    const refused: unknown = await useCase
      .execute({
        actorUserId: INES_ID,
        userId: CAMILLE_ID,
        icon: 'coffee',
        text: 'Pause',
        clearsAt: NOW,
      })
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(AccountRefusal);
    expect((refused as AccountRefusal).refusal).toEqual({ reason: 'user-not-found' });
    expect(statusMessageRefusalOf(refused)).toBeNull();
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it('answers user.not-found for an unknown account', async () => {
    const { mocks, useCase } = storeWith(null);

    await expect(
      useCase.execute({
        actorUserId: CAMILLE_ID,
        userId: CAMILLE_ID,
        icon: 'chat',
        text: 'Disponible',
        clearsAt: null,
      }),
    ).rejects.toEqual(new AccountRefusal({ reason: 'user-not-found' }));
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
