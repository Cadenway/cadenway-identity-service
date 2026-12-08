import { beforeEach, describe, expect, it } from 'vitest';

import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { TwoStepVerification } from '../../../../../domain/aggregates/two-step/two-step-verification.aggregate.js';
import { InMemoryAccounts } from '../../../../models/accounts/accounts.fixture.js';
import { FakeTotp } from '../../../../models/two-step/two-step.fixture.js';
import { FindReauthenticationMethods } from './find-reauthentication-methods.use-case.js';

const ENABLED_AT: Date = new Date('2026-11-09T13:00:00Z');

describe('FindReauthenticationMethods', () => {
  let accounts: InMemoryAccounts;
  let find: FindReauthenticationMethods;

  beforeEach(() => {
    accounts = new InMemoryAccounts();
    find = new FindReauthenticationMethods(accounts);
  });

  /**
   * Turns two-step verification on for an account.
   *
   * @param user - The account.
   */
  function enroll(user: User): void {
    accounts.state.twoStep.set(
      user.id,
      TwoStepVerification.enable(
        user.id,
        `sealed:${user.id}:JBSWY3DPEHPK3PXP`,
        FakeTotp.stepAt(ENABLED_AT),
        `handle-${user.id}`,
        ENABLED_AT,
      ),
    );
  }

  /**
   * Stores a verified account without a password, linked to GitHub.
   *
   * @param email - Its address.
   * @returns The account.
   */
  function passwordless(email: string): User {
    const user: User = accounts.seedUser(email, true, 'unused');
    accounts.state.credentials.delete(user.id);
    accounts.state.socialProviders.add(user.id);
    return user;
  }

  it('asks an account with a password for its password', async () => {
    const camille: User = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hash');

    await expect(find.execute({ userId: camille.id })).resolves.toEqual({ methods: ['password'] });
  });

  it('asks an account with a password and two-step verification for its app only', async () => {
    const camille: User = accounts.seedUser('camille.martin@ateliernord.fr', true, 'hash');
    enroll(camille);

    await expect(find.execute({ userId: camille.id })).resolves.toEqual({
      methods: ['authenticator-app'],
    });
  });

  it('asks a passwordless federated account for a code sent by email', async () => {
    const manon: User = passwordless('manon.durand@ateliernord.fr');

    await expect(find.execute({ userId: manon.id })).resolves.toEqual({
      methods: ['email-code'],
    });
  });

  it('asks a passwordless federated account with two-step verification for both proofs', async () => {
    const manon: User = passwordless('manon.durand@ateliernord.fr');
    enroll(manon);

    await expect(find.execute({ userId: manon.id })).resolves.toEqual({
      methods: ['email-code-and-authenticator-app'],
    });
  });

  it('keeps the password for a passwordless account the email flow refuses', async () => {
    const scheduled: User = accounts.seedUser(
      'ines.moreau@ateliernord.fr',
      true,
      'unused',
      new Date('2026-12-09T13:00:00Z'),
    );
    accounts.state.credentials.delete(scheduled.id);
    accounts.state.socialProviders.add(scheduled.id);

    await expect(find.execute({ userId: scheduled.id })).resolves.toEqual({
      methods: ['password'],
    });
  });
});
