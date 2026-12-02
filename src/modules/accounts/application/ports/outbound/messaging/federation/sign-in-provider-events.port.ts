import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import type { ClientDescription } from '../../../../models/sessions/client-description.model.js';
import type { SignInProviderChange } from '../../../../models/federated-sign-in/sign-in-provider-change.model.js';

/**
 * The security events of the sign-in providers of an account (`asyncapi/identity-service.yaml`),
 * appended to the outbox in the transaction of the change, with `organizationId: null` and the
 * user as actor. They carry no provider token, code or subject.
 */
export interface SignInProviderEvents {
  // #region Methods
  /** Appends `user.sign-in-provider-linked.v1` with the account at its next version. */
  linked(user: User, change: SignInProviderChange, client: ClientDescription): Promise<void>;

  /** Appends `user.sign-in-provider-unlinked.v1` with the account at its next version. */
  unlinked(user: User, change: SignInProviderChange, client: ClientDescription): Promise<void>;
  // #endregion
}
