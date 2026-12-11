import { CONFIG } from '@cadenway/nest-common';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import { DESKTOP_HANDOFF_EPOCH } from '../../../tokens/desktop-handoff/desktop-handoff-epoch.token.js';

/**
 * Constant desktopHandoffEpochProvider
 *
 * @description
 * Reads the handoff epoch from `IDENTITY_DESKTOP_HANDOFF_EPOCH`: `null` while it is unset.
 *
 * @type {FactoryProvider<number | null>}
 */
export const desktopHandoffEpochProvider: FactoryProvider<number | null> = {
  provide: DESKTOP_HANDOFF_EPOCH,
  inject: [CONFIG],
  useFactory: (config: AppConfig): number | null => config.IDENTITY_DESKTOP_HANDOFF_EPOCH ?? null,
};
