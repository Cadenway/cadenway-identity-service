import type { SamlMembership } from '../sessions/saml-membership.model.js';
import type { IssuedHandoffCode } from './issued-handoff-code.model.js';
import type { FederatedMembershipAuthority } from '../../ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { DesktopHandoffSecrets } from '../../ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';

/**
 * Class FakeDesktopHandoffSecrets
 *
 * @description
 * Handoff secrets whose codes are `handoff-code-<n>`, hashed as `hash:<code>`, and whose challenge
 * of a verifier is `challenge:<verifier>`.
 */
export class FakeDesktopHandoffSecrets implements DesktopHandoffSecrets {
  // #region Properties
  /**
   * Property issued
   *
   * @description
   * The number of codes drawn.
   *
   * @type {number}
   */
  private issued: number = 0;
  // #endregion

  // #region Methods
  /**
   * Method challengeOf
   *
   * @description
   * The challenge of a verifier.
   *
   * @param {string} verifier - The verifier.
   * @returns {string} Its challenge.
   */
  public static challengeOf(verifier: string): string {
    return `challenge:${verifier}`;
  }

  /**
   * Method issue
   *
   * @description
   * Draws the next code.
   *
   * @returns {IssuedHandoffCode} The code and its hash.
   */
  public issue(): IssuedHandoffCode {
    this.issued += 1;
    const code: string = `handoff-code-${String(this.issued)}`;
    return { code, codeHash: this.hashOf(code) };
  }

  /**
   * Method hashOf
   *
   * @description
   * The hash of a code.
   *
   * @param {string} code - The code.
   * @returns {string} Its hash.
   */
  public hashOf(code: string): string {
    return `hash:${code}`;
  }

  /**
   * Method verifies
   *
   * @description
   * Whether a verifier answers a challenge.
   *
   * @param {string} verifier - The verifier.
   * @param {string} challenge - The challenge.
   * @returns {boolean} Whether it does.
   */
  public verifies(verifier: string, challenge: string): boolean {
    return FakeDesktopHandoffSecrets.challengeOf(verifier) === challenge;
  }
  // #endregion
}

/**
 * Class FakeFederatedMemberships
 *
 * @description
 * The memberships Organization vouches for, by `<organizationId>/<userId>`; an `Error` makes the
 * lookup fail as an unreachable service does.
 */
export class FakeFederatedMemberships implements FederatedMembershipAuthority {
  // #region Properties
  /**
   * Property memberships
   *
   * @description
   * The live memberships, or the failure of their lookup.
   *
   * @type {Map<string, SamlMembership | Error>}
   */
  public readonly memberships: Map<string, SamlMembership | Error> = new Map<
    string,
    SamlMembership | Error
  >();
  // #endregion

  // #region Methods
  /**
   * Method find
   *
   * @description
   * Reads the live membership of a user in an organization.
   *
   * @param {string} organizationId - The organization.
   * @param {string} userId - The user.
   * @returns {Promise<SamlMembership | null>} The membership, or `null` without one.
   */
  public find(organizationId: string, userId: string): Promise<SamlMembership | null> {
    const membership: SamlMembership | Error | undefined = this.memberships.get(
      `${organizationId}/${userId}`,
    );
    return membership instanceof Error
      ? Promise.reject(membership)
      : Promise.resolve(membership ?? null);
  }
  // #endregion
}
