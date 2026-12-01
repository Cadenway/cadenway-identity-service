import type { User } from '@cadenway/contracts/types/internal/identity-service';

import type { AccountView } from '../../../../application/projections/accounts/account-view.projection.js';

/**
 * Function toUser
 *
 * @description
 * Maps an account to `User` of the contract, `displayName`, `jobTitle` and `timeZone` always sent,
 * and the five preferences of Compte › Préférences always sent since `@cadenway/contracts` 0.50.0:
 * their presence tells the gateway and the clients that this service saves them.
 *
 * @param {AccountView} view - The account.
 * @returns {User} The body of the account.
 */
export function toUser(view: AccountView): User {
  return {
    id: view.id,
    name: view.name,
    email: view.email,
    language: view.language,
    displayName: view.displayName,
    jobTitle: view.jobTitle,
    ...(view.avatarId === undefined ? {} : { avatarId: view.avatarId }),
    timeZone: view.timeZone,
    dateFormat: view.dateFormat,
    weekStart: view.weekStart,
    listDensity: view.listDensity,
    reducedMotion: view.reducedMotion,
    singleKeyShortcuts: view.singleKeyShortcuts,
    passwordChangedAt: view.passwordChangedAt.toISOString(),
    version: view.version,
  };
}
