import { describe, expect, it, vi } from 'vitest';

import { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { StatusMessage } from '../../../../../domain/value-objects/status-message/status-message.value-object.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { StatusMessageStore } from '../../../../ports/outbound/transactions/status-message/status-message-store.port.js';
import type { StatusMessageUnitOfWork } from '../../../../ports/outbound/transactions/status-message/status-message-unit-of-work.port.js';
import { ClearStatusMessage } from './clear-status-message.use-case.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** The service clock of the specs. */
const NOW: Date = new Date('2026-11-24T09:00:00Z');

/** "En réunion" until the end of the Sprint 14 review. */
const IN_REVIEW: StatusMessage = StatusMessage.of({
  icon: 'users',
  text: 'En réunion',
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

/** The status message of Camille's account, as stored at a generation. */
function camille(message: StatusMessage | null, generation: number): AccountStatusMessage {
  return AccountStatusMessage.restore({ userId: CAMILLE_ID, message, generation });
}

describe('ClearStatusMessage', () => {
  it('clears the current message with the next generation, then appends a null event', async () => {
    const { mocks, useCase } = storeWith(camille(IN_REVIEW, 3));

    await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID });

    const [, next] = mocks.save.mock.calls[0] as [AccountStatusMessage, AccountStatusMessage];
    expect(next.stored).toBeNull();
    expect(next.generation).toBe(4);
    expect(mocks.appendChanged).toHaveBeenCalledWith({
      userId: CAMILLE_ID,
      generation: 4,
      statusMessage: null,
    });
  });

  it('writes and emits nothing without a message', async () => {
    const { mocks, useCase } = storeWith(camille(null, 4));

    await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID });

    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('writes and emits nothing once the stored message expired', async () => {
    const { mocks, useCase } = storeWith(camille(IN_REVIEW, 1), new Date('2026-11-24T10:00:00Z'));

    await useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID });

    expect(mocks.save).not.toHaveBeenCalled();
    expect(mocks.appendChanged).not.toHaveBeenCalled();
  });

  it('answers user.not-found for another or an unknown account', async () => {
    const other = storeWith(camille(IN_REVIEW, 1));
    await expect(
      other.useCase.execute({
        actorUserId: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31',
        userId: CAMILLE_ID,
      }),
    ).rejects.toEqual(new AccountRefusal({ reason: 'user-not-found' }));
    expect(other.mocks.lock).not.toHaveBeenCalled();

    const unknown = storeWith(null);
    await expect(
      unknown.useCase.execute({ actorUserId: CAMILLE_ID, userId: CAMILLE_ID }),
    ).rejects.toEqual(new AccountRefusal({ reason: 'user-not-found' }));
  });
});
