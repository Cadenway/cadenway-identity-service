/**
 * The time the caller granted the request ran out before a federated flow transaction could take
 * its connection or its locks: nothing of that transaction is written. It carries `ETIMEDOUT`, the
 * code of a connection that timed out, so the routes answer it as an unavailable database
 * (`503 auth.federated-unavailable`).
 */
export class RequestDeadlineExceeded extends Error {
  // #region Properties
  /** The code the federated routes map to `503 auth.federated-unavailable`. */
  public readonly code = 'ETIMEDOUT';
  // #endregion

  // #region Constructor
  /** Carries no detail of the flow. */
  public constructor() {
    super('The request deadline ended before the federated flow transaction.');
    this.name = 'RequestDeadlineExceeded';
  }
  // #endregion
}
