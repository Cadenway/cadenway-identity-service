import type { LinkedFederatedAccount } from '../../../../../domain/value-objects/federated-sign-in/linked-federated-account.value-object.js';
import type { SocialSignUpProvisionInput } from '../../../../models/federated-sign-in/social-sign-up-provision.model.js';

/** Creates the account, its provider link and their events in the current transaction. */
export interface SocialSignUpProvisioner {
  // #region Methods
  /** Creates a fresh account and link, or refuses an existing identity or address. */
  provision(input: SocialSignUpProvisionInput): Promise<LinkedFederatedAccount | null>;
  // #endregion
}
