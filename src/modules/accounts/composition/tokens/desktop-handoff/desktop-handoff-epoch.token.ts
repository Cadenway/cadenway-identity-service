/**
 * Constant DESKTOP_HANDOFF_EPOCH
 *
 * @description
 * Token of the handoff epoch of the desktop sign-in handoff: the deployment setting
 * `IDENTITY_DESKTOP_HANDOFF_EPOCH`, a positive integer, or `null` while the handoff is off.
 *
 * @type {unique symbol}
 */
export const DESKTOP_HANDOFF_EPOCH: unique symbol = Symbol('DesktopHandoffEpoch');
