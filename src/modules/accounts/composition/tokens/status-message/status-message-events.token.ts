/**
 * Token of the factory that builds the `StatusMessageEvents` adapter of a system transaction,
 * `(transaction: TransactionScope) => StatusMessageEvents`. Bound to the outbox adapter of
 * `user.status-message-changed.v1` once the installed `@cadenway/contracts` declares that event.
 */
export const STATUS_MESSAGE_EVENTS: unique symbol = Symbol('AccountsStatusMessageEvents');
