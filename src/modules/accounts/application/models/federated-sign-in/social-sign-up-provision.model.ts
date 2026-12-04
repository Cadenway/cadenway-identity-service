import type { FederatedIdentity } from '../../../domain/value-objects/federated-sign-in/federated-identity.value-object.js';

/** Data verified before provisioning an account in the flow's transaction. */
export interface SocialSignUpProvisionInput {
  // #region Properties
  /** Exact verified provider subject. */
  readonly identity: FederatedIdentity;

  /** OAuth application that verified the identity. */
  readonly clientId: string;

  /** Verified primary address. */
  readonly email: string;

  /** Name supplied by the provider. */
  readonly name: string;

  /** Account language selected at the start of sign-up. */
  readonly language: string;

  /** Transaction timestamp. */
  readonly now: Date;

  /** Display label of the provider account. */
  readonly accountLabel: string | null;
  // #endregion
}
