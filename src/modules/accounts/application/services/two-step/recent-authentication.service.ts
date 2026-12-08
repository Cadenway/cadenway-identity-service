import type { ReauthenticationMethod } from '../../models/authentication/reauthentication-method.model.js';
import type { Refusal } from '../../models/authentication/refusal.model.js';
import type { AccountsStore } from '../../models/transactions/accounts-store.model.js';

/**
 * Function reauthenticationMethods
 *
 * @description
 * The methods that confirm the person of an account ("Recent authentication" of the internal
 * contract), exactly those the re-authentication route accepts for it: a verified account with an
 * active social link, no password and no scheduled deletion confirms by email
 * (`[email-code]`, or `[email-code-and-authenticator-app]` with two-step verification); any other
 * account uses `[password]` without two-step verification and `[authenticator-app]` with it, a
 * password being refused for it without being checked or counted.
 *
 * @param {AccountsStore} store - The repositories of the transaction.
 * @param {string} userId - The account.
 * @returns {Promise<readonly ReauthenticationMethod[]>} The methods, one per proof the route takes.
 */
export async function reauthenticationMethods(
  store: AccountsStore,
  userId: string,
): Promise<readonly ReauthenticationMethod[]> {
  const hasPassword: boolean = (await store.credentials.findHash(userId)) !== null;
  const hasTwoStep: boolean = (await store.twoStep.find(userId)) !== null;
  const user = !hasPassword ? await store.users.findById(userId) : null;
  if (
    user?.isVerified === true &&
    user.deleteAt === null &&
    (await store.hasLinkedSocialProvider(userId))
  ) {
    return [hasTwoStep ? 'email-code-and-authenticator-app' : 'email-code'];
  }
  return [hasTwoStep ? 'authenticator-app' : 'password'];
}

/**
 * Function reauthenticationRequired
 *
 * @description
 * The refusal of a guarded route without a recent authentication that counts for the account:
 * `auth.reauthentication-required` with the `reauthenticationMethods` of the account.
 *
 * @param {AccountsStore} store - The repositories of the transaction.
 * @param {string} userId - The account.
 * @returns {Promise<Refusal>} `auth.reauthentication-required` with its methods.
 */
export async function reauthenticationRequired(
  store: AccountsStore,
  userId: string,
): Promise<Refusal> {
  return {
    reason: 'reauthentication-required',
    methods: await reauthenticationMethods(store, userId),
  };
}
