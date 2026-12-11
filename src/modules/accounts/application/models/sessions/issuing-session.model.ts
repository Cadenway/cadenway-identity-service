import type { SamlMembership } from './saml-membership.model.js';

/**
 * Interface IssuingSession
 *
 * @description
 * What a desktop session takes from the open browser session that issued its handoff code: the
 * membership it acts through, where the desktop session starts, and the SAML source membership and
 * link it is bound to, which the desktop session keeps.
 */
export interface IssuingSession {
  // #region Properties
  /** The membership the session acts through, `null` when it acts on no organization. */
  readonly membership: SamlMembership | null;

  /** The source membership of a session opened by a SAML sign-in, `null` otherwise. */
  readonly samlMembership: SamlMembership | null;

  /** The SAML link of that sign-in, `null` without one. */
  readonly samlLinkId: string | null;
  // #endregion
}
