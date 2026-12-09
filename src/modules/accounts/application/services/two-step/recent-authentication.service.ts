import type { ReauthenticationMethod } from '../../models/authentication/reauthentication-method.model.js';
import type { Refusal } from '../../models/authentication/refusal.model.js';
import type { CompanySso } from '../../models/federated-sign-in/company-sso.model.js';
import type { AccountsStore } from '../../models/transactions/accounts-store.model.js';

/**
 * Function reauthenticationMethods
 *
 * @description
 * The methods that confirm the person of an account ("Recent authentication" of the internal
 * contract), exactly those the re-authentication routes accept for it. A verified account without a
 * password and not scheduled for deletion that is of the company SSO only (`CompanySso`) confirms at
 * its SAML identity provider (`[sso]`, or `[sso-and-authenticator-app]` with two-step verification)
 * once the deployment setting enables it, and by email until then; such an account with an active
 * social link instead confirms by email (`[email-code]`, or `[email-code-and-authenticator-app]`).
 * Any other account uses `[password]` without two-step verification and `[authenticator-app]` with
 * it, a password being refused for it without being checked or counted.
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
  if (user?.isVerified === true && user.deleteAt === null) {
    const companySso: CompanySso | null = await store.companySso(userId);
    if (companySso?.enabled === true) {
      return [hasTwoStep ? 'sso-and-authenticator-app' : 'sso'];
    }
    if (companySso !== null || (await store.hasLinkedSocialProvider(userId))) {
      return [hasTwoStep ? 'email-code-and-authenticator-app' : 'email-code'];
    }
  }
  return [hasTwoStep ? 'authenticator-app' : 'password'];
}

/**
 * Whether the account confirms with the proof of a route: its methods name exactly that method.
 *
 * @param store - The repositories of the transaction.
 * @param userId - The account.
 * @param accepted - The methods the route takes.
 * @returns Whether the account's method is one of them.
 */
export async function confirmsWith(
  store: AccountsStore,
  userId: string,
  accepted: readonly ReauthenticationMethod[],
): Promise<boolean> {
  const [method] = await reauthenticationMethods(store, userId);
  return method !== undefined && accepted.includes(method);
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
