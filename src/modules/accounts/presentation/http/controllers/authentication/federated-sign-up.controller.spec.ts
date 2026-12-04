import { StartFederatedSignUpInternalBody } from '@cadenway/contracts/validators/internal/identity-service';
import { describe, expect, it, vi } from 'vitest';

import type { StartSocialSignIn } from '../../../../application/use-cases/commands/federated-sign-in/start-social-sign-in/start-social-sign-in.use-case.js';
import type { ListEnabledSignInProviders } from '../../../../application/use-cases/queries/federated-sign-in/list-enabled-sign-in-providers/list-enabled-sign-in-providers.use-case.js';
import { FederatedSignUpController } from './federated-sign-up.controller.js';

describe('federated sign-up routes', () => {
  it('lists only GitHub when it is configured', () => {
    const list = { execute: () => ['google', 'github'] } as unknown as ListEnabledSignInProviders;
    const controller = new FederatedSignUpController(list, null);
    expect(controller.list()).toEqual({ providers: [{ provider: 'github' }] });
  });

  it('rejects missing terms, another provider and extra fields', () => {
    expect(StartFederatedSignUpInternalBody.safeParse({ provider: 'github' }).success).toBe(false);
    expect(
      StartFederatedSignUpInternalBody.safeParse({ provider: 'google', acceptTerms: true }).success,
    ).toBe(false);
    expect(
      StartFederatedSignUpInternalBody.safeParse({
        provider: 'github',
        acceptTerms: true,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it('starts GitHub with accepted terms and maps the binding', async () => {
    const execute = vi.fn().mockResolvedValue({
      kind: 'started',
      authorizationUrl: 'https://github.com/login/oauth/authorize',
      browserBinding: 'binding',
      expiresAt: new Date('2026-01-01T00:00:00Z'),
    });
    const controller = new FederatedSignUpController(
      { execute: () => ['github'] } as unknown as ListEnabledSignInProviders,
      { execute } as unknown as StartSocialSignIn,
    );
    const body = StartFederatedSignUpInternalBody.parse({
      provider: 'github',
      acceptTerms: true,
      language: 'fr',
    });
    await expect(controller.start(body)).resolves.toEqual({
      authorizationUrl: 'https://github.com/login/oauth/authorize',
      browserBinding: 'binding',
      expiresAt: '2026-01-01T00:00:00.000Z',
    });
    expect(execute).toHaveBeenCalledWith({
      provider: 'github',
      acceptTerms: true,
      language: 'fr',
      rememberMe: false,
    });
  });
});
