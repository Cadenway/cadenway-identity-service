import { StatusMessageClearsAtPassedError } from '../../../domain/errors/status-message/status-message-clears-at-passed.error.js';

/**
 * Identifies a status message rule failure at the application boundary, for the HTTP adapter to
 * answer `422 status-message.clears-at-passed`. An unknown or foreign account is an
 * `AccountRefusal` of reason `user-not-found`; any other error is not a refusal (`null`).
 */
export function statusMessageRefusalOf(
  error: unknown,
): { readonly reason: 'clears-at-passed' } | null {
  return error instanceof StatusMessageClearsAtPassedError ? { reason: 'clears-at-passed' } : null;
}
