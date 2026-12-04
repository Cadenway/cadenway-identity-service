import type { Refusal } from '../../models/authentication/refusal.model.js';
import type { AccountsStore } from '../../models/transactions/accounts-store.model.js';

/**
 * Function reauthenticationRequired
 *
 * @description
 * The refusal of a guarded route without a recent authentication that counts for the account
 * ("Recent authentication" of the internal contract): `details.methods` is `[password]` without
 * two-step verification, `[authenticator-app]` with it. Passwordless accounts confirm by email,
 * and additionally use their authenticator app when two-step verification is enabled.
 *
 * @param {AccountsStore} store - The repositories of the transaction.
 * @param {string} userId - The account.
 * @returns {Promise<Refusal>} `auth.reauthentication-required` with its methods.
 */
export async function reauthenticationRequired(
  store: AccountsStore,
  userId: string,
): Promise<Refusal> {
  const hasPassword: boolean = (await store.credentials.findHash(userId)) !== null;
  const hasTwoStep: boolean = (await store.twoStep.find(userId)) !== null;
  const user = !hasPassword ? await store.users.findById(userId) : null;
  if (
    user?.isVerified === true &&
    user.deleteAt === null &&
    (await store.hasLinkedSocialProvider(userId))
  ) {
    return {
      reason: 'reauthentication-required',
      methods: [hasTwoStep ? 'email-code-and-authenticator-app' : 'email-code'],
    };
  }
  return {
    reason: 'reauthentication-required',
    methods: [hasTwoStep ? 'authenticator-app' : 'password'],
  };
}
