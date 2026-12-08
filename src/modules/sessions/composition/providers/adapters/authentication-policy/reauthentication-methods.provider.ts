import type { FactoryProvider } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { FindReauthenticationMethods } from '../../../../../accounts/public/authentication/find-reauthentication-methods.js';
import type { FindReauthenticationMethodsOutput } from '../../../../../accounts/public/authentication/find-reauthentication-methods.js';
import type { ReauthenticationMethod } from '../../../../application/models/authentication-policy/reauthentication-method.model.js';
import type { ReauthenticationMethods } from '../../../../application/ports/outbound/accounts/authentication-policy/reauthentication-methods.port.js';
import { REAUTHENTICATION_METHODS } from '../../../tokens/authentication-policy/reauthentication-methods.token.js';

/**
 * Constant reauthenticationMethodsProvider
 *
 * @description
 * Binds the `ReauthenticationMethods` port of this module to `FindReauthenticationMethods`, which
 * the accounts module exports. The accounts module imports this one, which therefore cannot import
 * it back: the provider is looked up in the application when a refusal needs it, never at
 * start-up. It reads in a system transaction of its own.
 *
 * @type {FactoryProvider<ReauthenticationMethods>}
 */
export const reauthenticationMethodsProvider: FactoryProvider<ReauthenticationMethods> = {
  provide: REAUTHENTICATION_METHODS,
  inject: [ModuleRef],
  useFactory: (moduleRef: ModuleRef): ReauthenticationMethods => ({
    find: async (userId: string): Promise<readonly ReauthenticationMethod[]> => {
      const found: FindReauthenticationMethodsOutput = await moduleRef
        .get(FindReauthenticationMethods, { strict: false })
        .execute({ userId });
      return found.methods;
    },
  }),
};
