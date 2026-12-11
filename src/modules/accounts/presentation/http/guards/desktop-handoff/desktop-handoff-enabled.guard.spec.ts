import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { DesktopHandoffEnabledGuard } from './desktop-handoff-enabled.guard.js';

describe('DesktopHandoffEnabledGuard', () => {
  it('lets the handoff routes through while an epoch is set', () => {
    expect(
      new DesktopHandoffEnabledGuard({ IDENTITY_DESKTOP_HANDOFF_EPOCH: 1 }).canActivate(),
    ).toBe(true);
  });

  it('answers them as unknown while the handoff is off', () => {
    expect(() => new DesktopHandoffEnabledGuard({}).canActivate()).toThrow(NotFoundException);
  });
});
