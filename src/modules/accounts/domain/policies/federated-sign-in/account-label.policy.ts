// `LinkedSignInProvider.accountLabel`: at most 254 characters, display text without controls.
const accountLabelPattern = /^[^\p{Cc}]{1,254}$/u;

/**
 * The display label of a provider account as a link keeps it (`LinkedSignInProvider.accountLabel`
 * of `openapi/internal/identity-service.yaml`): the value when it fits the contract, otherwise
 * `null`, so a label the contract would refuse never blocks a verified sign-in or link.
 */
export function normalizeAccountLabel(value: string | null | undefined): string | null {
  return typeof value === 'string' && accountLabelPattern.test(value) ? value : null;
}
