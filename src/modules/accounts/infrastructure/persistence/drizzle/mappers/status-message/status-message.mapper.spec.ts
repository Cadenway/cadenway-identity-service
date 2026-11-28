import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AccountStatusMessage } from '../../../../../domain/aggregates/status-message/account-status-message.aggregate.js';
import { toAccountStatusMessage } from './status-message.mapper.js';

/** The account of Camille Martin, of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** The status columns of Camille's row with a message, before any override. */
const ROW = {
  id: CAMILLE_ID,
  timeZone: 'Europe/Paris',
  statusMessageIcon: 'users',
  statusMessageText: 'En réunion',
  statusMessageClearAfter: 'never',
  statusMessageClearsAt: null,
  statusMessageVersion: 3,
};

describe('toAccountStatusMessage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('restores a stored message with its version and the time zone of the profile', () => {
    const restored: AccountStatusMessage = toAccountStatusMessage(ROW);

    expect(restored.stored?.snapshot).toEqual({
      icon: 'users',
      text: 'En réunion',
      clearAfter: 'never',
      clearsAt: null,
    });
    expect(restored.version).toBe(3);
    expect(restored.timeZone).toBe('Europe/Paris');
  });

  it('reads a row without a message as absent', () => {
    const restored: AccountStatusMessage = toAccountStatusMessage({
      ...ROW,
      statusMessageIcon: null,
      statusMessageText: null,
      statusMessageClearAfter: null,
      statusMessageVersion: 0,
    });

    expect(restored.stored).toBeNull();
    expect(restored.unreadable).toBe(false);
  });

  it('reads a stored message that breaks a rule as absent, at the same version, with a warning', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const restored: AccountStatusMessage = toAccountStatusMessage({
      ...ROW,
      statusMessageText: String.fromCharCode(0x200b, 0x200b),
    });

    expect(restored.stored).toBeNull();
    expect(restored.version).toBe(3);
    expect(restored.unreadable).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });
});
