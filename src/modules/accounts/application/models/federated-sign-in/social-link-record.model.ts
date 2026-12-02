import type { FederatedIdentity } from '../../../domain/value-objects/federated-sign-in/federated-identity.value-object.js';

/** An active social link of an account, as the card "Fournisseurs de connexion" lists it. */
export interface SocialLinkRecord {
  // #region Properties
  /** The link, which changes when an identity is linked again. */
  readonly id: string;

  /** The verified provider identity, never shown. */
  readonly identity: FederatedIdentity & {
    readonly provider: 'google' | 'github' | 'microsoft' | 'gitlab';
  };

  /** How the provider account is shown, or `null` when the provider gave none. */
  readonly accountLabel: string | null;

  /** When the link was made. */
  readonly linkedAt: Date;

  /** The last federated sign-in through it that opened a session or a challenge. */
  readonly lastUsedAt: Date | null;
  // #endregion
}
