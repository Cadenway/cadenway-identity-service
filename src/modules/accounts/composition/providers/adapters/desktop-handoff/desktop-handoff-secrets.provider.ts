import type { FactoryProvider } from '@nestjs/common';

import type { DesktopHandoffSecrets } from '../../../../application/ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';
import { RandomDesktopHandoffSecrets } from '../../../../infrastructure/adapters/security/random-desktop-handoff-secrets.adapter.js';
import { DESKTOP_HANDOFF_SECRETS } from '../../../tokens/desktop-handoff/desktop-handoff-secrets.token.js';

/**
 * Constant desktopHandoffSecretsProvider
 *
 * @description
 * Binds the `DesktopHandoffSecrets` port to `node:crypto`.
 *
 * @type {FactoryProvider<DesktopHandoffSecrets>}
 */
export const desktopHandoffSecretsProvider: FactoryProvider<DesktopHandoffSecrets> = {
  provide: DESKTOP_HANDOFF_SECRETS,
  useFactory: (): DesktopHandoffSecrets => new RandomDesktopHandoffSecrets(),
};
