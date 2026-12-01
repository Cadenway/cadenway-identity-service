/**
 * Interface ApplyOwnershipTransferInput
 *
 * @description
 * One `organization.ownership-transferred.v1` of `asyncapi/organization-service.yaml`, validated
 * against its AsyncAPI schema by the consumer of the kit: the two memberships whose roles it
 * changes, each with the version it reached.
 */
export interface ApplyOwnershipTransferInput {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization, the organization of the event envelope.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property newOwner
   *
   * @description
   * The membership that became the owner, from `admin` or `member`.
   *
   * @type {{ readonly memberId: string; readonly userId: string; readonly membershipVersion: number }}
   * @readonly
   */
  readonly newOwner: {
    readonly memberId: string;
    readonly userId: string;
    readonly membershipVersion: number;
  };

  /**
   * Property previousOwner
   *
   * @description
   * The membership that was the owner, now `admin`.
   *
   * @type {{ readonly memberId: string; readonly userId: string; readonly membershipVersion: number }}
   * @readonly
   */
  readonly previousOwner: {
    readonly memberId: string;
    readonly userId: string;
    readonly membershipVersion: number;
  };

  /**
   * Property occurredAt
   *
   * @description
   * When organization-service committed the transfer.
   *
   * @type {Date}
   * @readonly
   */
  readonly occurredAt: Date;
  // #endregion
}
