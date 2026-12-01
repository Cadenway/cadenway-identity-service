import { LookupStatusMessagesInternalResponse } from '@cadenway/contracts/validators/internal/identity-service';
import { describe, expect, it } from 'vitest';

import { toStatusMessageLookupResult } from './status-message-lookup.mapper.js';

/** Camille Martin (CM), of Atelier Nord. */
const CAMILLE_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** Hugo Dupont (HD), of Atelier Nord. */
const HUGO_ID: string = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b32';

describe('toStatusMessageLookupResult', () => {
  it('maps each account with its message in UTC with Z, or null, and its version', () => {
    const result = toStatusMessageLookupResult({
      items: [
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
        { userId: HUGO_ID, statusMessage: null, version: 0 },
      ],
    });

    expect(LookupStatusMessagesInternalResponse.parse(result)).toEqual(result);
    expect(result).toEqual({
      items: [
        {
          userId: CAMILLE_ID,
          statusMessage: {
            icon: 'users',
            text: 'En réunion',
            clearAfter: '1-hour',
            clearsAt: '2026-11-24T10:00:00.000Z',
          },
          version: 4,
        },
        { userId: HUGO_ID, statusMessage: null, version: 0 },
      ],
    });
  });

  it('keeps a message that never clears with a null clearsAt', () => {
    expect(
      toStatusMessageLookupResult({
        items: [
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
      }).items[0]?.statusMessage,
    ).toEqual({ icon: 'headphones', text: 'Concentration', clearAfter: 'never', clearsAt: null });
  });

  it('maps no account to an empty list', () => {
    expect(toStatusMessageLookupResult({ items: [] })).toEqual({ items: [] });
  });
});
