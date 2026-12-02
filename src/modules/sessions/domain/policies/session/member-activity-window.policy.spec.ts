import { describe, expect, it } from 'vitest';

import { memberActivityWindowOf } from './member-activity-window.policy.js';

describe('memberActivityWindowOf', () => {
  it('starts the window at the last multiple of five minutes in UTC', () => {
    expect(memberActivityWindowOf(new Date('2026-11-24T08:12:31.456Z'))).toEqual(
      new Date('2026-11-24T08:10:00Z'),
    );
  });

  it('keeps an instant that starts a window', () => {
    expect(memberActivityWindowOf(new Date('2026-11-24T08:15:00Z'))).toEqual(
      new Date('2026-11-24T08:15:00Z'),
    );
  });

  it('puts the last millisecond before a boundary in the previous window', () => {
    expect(memberActivityWindowOf(new Date('2026-11-24T08:14:59.999Z'))).toEqual(
      new Date('2026-11-24T08:10:00Z'),
    );
  });
});
