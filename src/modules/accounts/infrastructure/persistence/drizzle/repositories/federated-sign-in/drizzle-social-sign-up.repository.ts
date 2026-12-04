import type { TransactionScope } from '@cadenway/nest-common/database';
import { eq } from 'drizzle-orm';

import type { AccountEvents } from '../../../../../application/ports/outbound/messaging/accounts/account-events.port.js';
import type { SocialSignUpProvisionInput } from '../../../../../application/models/federated-sign-in/social-sign-up-provision.model.js';
import type { SocialSignUpProvisioner } from '../../../../../application/ports/outbound/transactions/federation/social-sign-up-provisioner.port.js';
import { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { FederatedSignInRefusedError } from '../../../../../domain/errors/federated-sign-in/federated-sign-in-refused.error.js';
import { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import type { LinkedFederatedAccount } from '../../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import { toUser } from '../../mappers/accounts/user.mapper.js';
import { DrizzleUserRepository } from '../../repositories/accounts/drizzle-user.repository.js';
import { DrizzleCodeRequestRepository } from '../../repositories/authentication/drizzle-code-request.repository.js';
import { DrizzleFederatedAccountLinkRepository } from '../../repositories/federated-sign-in/drizzle-federated-account-link.repository.js';
import users from '../../schemas/accounts/user.schema.js';
import { federatedAccountLinks } from '../../schemas/federated-sign-in/federated-account-link.schema.js';

/** Provisions a fresh social account within the caller's system transaction. */
export class DrizzleSocialSignUpProvisioner implements SocialSignUpProvisioner {
  // #region Constructor
  /** Binds the account and link writes to the caller's system transaction and outbox. */
  public constructor(
    private readonly scope: TransactionScope,
    private readonly events: AccountEvents,
  ) {
    if (scope.kind !== 'system' || scope.organizationId !== null) {
      throw new Error('Social sign-up requires a system transaction.');
    }
  }
  // #endregion

  // #region Methods
  /**
   * Reserves the normalized address using the same lock as password sign-up, then creates the
   * account, provider link and two account events. A concurrent link conflict throws so the caller
   * rolls the whole transaction back, including the account and any recorded events.
   */
  public async provision(
    input: SocialSignUpProvisionInput,
  ): Promise<LinkedFederatedAccount | null> {
    if (input.identity.provider === 'saml') {
      throw new Error('Social sign-up requires a social identity.');
    }

    const email = EmailAddress.of(input.email);
    const accounts = new DrizzleUserRepository(this.scope.db);
    const links = new DrizzleFederatedAccountLinkRepository(this.scope);
    await new DrizzleCodeRequestRepository(this.scope.db).lock(email);

    if ((await accounts.findByEmail(email, true)) !== null) return null;
    if ((await links.readByIdentity(input.identity)) !== null) return null;

    const registration = User.register(email, input.name, input.now, input.language);
    const [row] = await this.scope.db
      .insert(users)
      .values({
        email: registration.email.value,
        name: registration.name,
        language: registration.language,
        displayName: registration.displayName,
        jobTitle: registration.jobTitle,
        timeZone: registration.timeZone,
        ...registration.preferences.snapshot,
        version: registration.version,
        signUpCount: registration.signUpCount,
        passwordChangedAt: registration.passwordChangedAt,
      })
      .onConflictDoNothing({ target: users.email })
      .returning();
    if (row === undefined) return null;

    const user = toUser(row);
    const link = await links.insert(user.id, input.identity);
    if (link === null) throw new FederatedSignInRefusedError();

    await this.scope.db
      .update(federatedAccountLinks)
      .set({ accountLabel: input.accountLabel, clientId: input.clientId })
      .where(eq(federatedAccountLinks.id, link.id));
    await this.events.userSignedUp(user);
    const verified = user.verifyProviderEmail(input.now);
    await accounts.update(verified);
    await this.events.userEmailVerified(verified);
    return { ...link, clientId: input.clientId };
  }
  // #endregion
}
