import type { User } from '../../../../../domain/aggregates/account/user.aggregate.js';
import { toAccountView } from '../../../../mappers/accounts/account-view.mapper.js';
import { toNewDeviceNotice } from '../../../../mappers/sessions/new-device-notice.mapper.js';
import { AccountRefusal } from '../../../../models/authentication/account-refusal.model.js';
import type { DesktopHandoffCode } from '../../../../models/desktop-handoff/desktop-handoff-code.model.js';
import { MembershipUnverifiable } from '../../../../models/federated-sign-in/membership-unverifiable.model.js';
import type { IssuingSession } from '../../../../models/sessions/issuing-session.model.js';
import type { OpenedSession } from '../../../../models/sessions/opened-session.model.js';
import type { SamlMembership } from '../../../../models/sessions/saml-membership.model.js';
import type { AccountsStore } from '../../../../models/transactions/accounts-store.model.js';
import type { Clock } from '../../../../ports/outbound/clock/accounts/clock.port.js';
import type { FederatedMembershipAuthority } from '../../../../ports/outbound/identity/memberships/federated-membership-authority.port.js';
import type { AccountSessions } from '../../../../ports/outbound/identity/sessions/account-sessions.port.js';
import type { SessionOpener } from '../../../../ports/outbound/identity/sessions/session-opener.port.js';
import type { DesktopHandoffSecrets } from '../../../../ports/outbound/security/desktop-handoff/desktop-handoff-secrets.port.js';
import type { AccountsUnitOfWork } from '../../../../ports/outbound/transactions/accounts/accounts-unit-of-work.port.js';
import type { RedeemDesktopHandoffInput } from './redeem-desktop-handoff.input.js';
import type { RedeemDesktopHandoffOutput } from './redeem-desktop-handoff.output.js';

/**
 * Class RedeemDesktopHandoff
 *
 * @description
 * Opens the session of the desktop window with a handoff code
 * (`POST /internal/v1/auth/desktop-handoffs/redemption`, "Desktop sign-in handoff" of the internal
 * contract). In this order:
 *
 * 1. A transaction of its own deletes the code by its SHA-256 and commits, whatever follows: at
 *    most one redemption of a code is ever attempted to the end, and a code is spent once received.
 * 2. Outside any transaction: the `S256` check of the verifier against the challenge (constant
 *    time), the epoch of the code against the current one, its expiry.
 * 3. A read-only look at the account (its deletion not scheduled) and at the issuing session (still
 *    open), whose SAML source membership, when it has one, is verified with organization-service
 *    outside any transaction: an ended membership is refused, and one that cannot be verified
 *    throws `MembershipUnverifiable` (`503 organization.unavailable`) without a session.
 * 4. A last transaction locks the account, then its session revocation generation, as every
 *    account-wide revocation does, and checks that the generation is still the one of the code,
 *    then locks the issuing session and checks, after any wait for that lock, that it is open with
 *    the same SAML source, that the code has not expired by the database clock read then, and that
 *    no deletion is scheduled. It opens
 *    a persistent session of the account for the `client`, with no recent authentication, in the
 *    current membership of the issuing session while it is still active, bound to its SAML source,
 *    and with the notice of a new device. It cancels no deletion.
 *
 * Every refusal is `auth.desktop-handoff-refused`, which discloses no reason.
 */
export class RedeemDesktopHandoff {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transactions of the redemption.
   *
   * @type {AccountsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: AccountsUnitOfWork;

  /**
   * Property sessions
   *
   * @description
   * The sessions and the revocation generation of the account.
   *
   * @type {AccountSessions}
   * @readonly
   */
  private readonly sessions: AccountSessions;

  /**
   * Property opener
   *
   * @description
   * Opens the desktop session in the last transaction.
   *
   * @type {SessionOpener}
   * @readonly
   */
  private readonly opener: SessionOpener;

  /**
   * Property memberships
   *
   * @description
   * organization-service, which vouches for a SAML source membership; `null` when not configured.
   *
   * @type {FederatedMembershipAuthority | null}
   * @readonly
   */
  private readonly memberships: FederatedMembershipAuthority | null;

  /**
   * Property secrets
   *
   * @description
   * Hashes the code and checks the verifier.
   *
   * @type {DesktopHandoffSecrets}
   * @readonly
   */
  private readonly secrets: DesktopHandoffSecrets;

  /**
   * Property clock
   *
   * @description
   * The time of the first checks.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;

  /**
   * Property epoch
   *
   * @description
   * The handoff epoch, `null` while the handoff is off.
   *
   * @type {number | null}
   * @readonly
   */
  private readonly epoch: number | null;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transactions, the sessions, the membership authority, the secrets, the clock and the
   * epoch.
   *
   * @param {AccountsUnitOfWork} unitOfWork - The transactions.
   * @param {AccountSessions} sessions - The sessions of the account.
   * @param {SessionOpener} opener - Opens the desktop session.
   * @param {FederatedMembershipAuthority | null} memberships - organization-service.
   * @param {DesktopHandoffSecrets} secrets - The codes and the verifier check.
   * @param {Clock} clock - The time of the first checks.
   * @param {number | null} epoch - The handoff epoch.
   * @constructor
   */
  public constructor(
    unitOfWork: AccountsUnitOfWork,
    sessions: AccountSessions,
    opener: SessionOpener,
    memberships: FederatedMembershipAuthority | null,
    secrets: DesktopHandoffSecrets,
    clock: Clock,
    epoch: number | null,
  ) {
    this.unitOfWork = unitOfWork;
    this.sessions = sessions;
    this.opener = opener;
    this.memberships = memberships;
    this.secrets = secrets;
    this.clock = clock;
    this.epoch = epoch;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Redeems the code.
   *
   * @param {RedeemDesktopHandoffInput} input - The code, the verifier and the client.
   * @returns {Promise<RedeemDesktopHandoffOutput>} The desktop session and the account.
   * @throws {AccountRefusal} `auth.desktop-handoff-refused` or `desktop-handoff-disabled`.
   * @throws {MembershipUnverifiable} When the SAML source membership cannot be verified.
   */
  public async execute(input: RedeemDesktopHandoffInput): Promise<RedeemDesktopHandoffOutput> {
    const epoch: number | null = this.epoch;
    if (epoch === null) {
      throw new AccountRefusal({ reason: 'desktop-handoff-disabled' });
    }
    const codeHash: string = this.secrets.hashOf(input.code);
    const code: DesktopHandoffCode | null = await this.unitOfWork.run(
      (store: AccountsStore): Promise<DesktopHandoffCode | null> =>
        store.desktopHandoffs.takeCode(codeHash),
    );
    if (
      code === null ||
      !this.secrets.verifies(input.codeVerifier, code.codeChallenge) ||
      code.epoch !== epoch ||
      code.expiresAt.getTime() <= this.clock.now().getTime()
    ) {
      throw refused();
    }
    const issuing: IssuingSession | null = await this.issuingSessionOf(code);
    if (issuing === null) {
      throw refused();
    }
    if (issuing.samlMembership !== null) {
      const memberId: string | null = await this.liveMemberId(
        issuing.samlMembership.organizationId,
        code.userId,
      );
      if (memberId !== issuing.samlMembership.memberId) {
        throw refused();
      }
    }
    const opened: RedeemDesktopHandoffOutput | null = await this.unitOfWork.run(
      (store: AccountsStore): Promise<RedeemDesktopHandoffOutput | null> =>
        this.open(store, code, issuing.samlMembership, input),
    );
    if (opened === null) {
      throw refused();
    }
    return opened;
  }

  /**
   * Method issuingSessionOf
   *
   * @description
   * Reads, without a lock, whether the account has no scheduled deletion and the issuing session is
   * still open, with its membership and SAML source.
   *
   * @param {DesktopHandoffCode} code - The code.
   * @returns {Promise<IssuingSession | null>} The issuing session, or `null` to refuse.
   */
  private async issuingSessionOf(code: DesktopHandoffCode): Promise<IssuingSession | null> {
    return this.unitOfWork.run(async (store: AccountsStore): Promise<IssuingSession | null> => {
      const user: User | null = await store.users.findById(code.userId);
      if (user?.deleteAt !== null) {
        return null;
      }
      return this.sessions.describe(user.id, code.sessionId, false);
    });
  }

  /**
   * Method open
   *
   * @description
   * The last transaction: the lock on the account and its generation, the checks again, and the
   * desktop session.
   *
   * @param {AccountsStore} store - The transaction.
   * @param {DesktopHandoffCode} code - The code.
   * @param {SamlMembership | null} verified - The SAML source membership verified before.
   * @param {RedeemDesktopHandoffInput} input - The client.
   * @returns {Promise<RedeemDesktopHandoffOutput | null>} The session, or `null` to refuse.
   */
  private async open(
    store: AccountsStore,
    code: DesktopHandoffCode,
    verified: SamlMembership | null,
    input: RedeemDesktopHandoffInput,
  ): Promise<RedeemDesktopHandoffOutput | null> {
    const user: User | null = await store.users.lock(code.userId);
    if (user === null) {
      return null;
    }
    const generation: number = await this.sessions.lockRevocationGeneration(user.id);
    if (generation !== code.revocationGeneration) {
      return null;
    }
    // The issuing session is locked before the database clock is read, so a wait for its lock (a
    // revocation or a change of organization) counts against the life of the code.
    const issuing: IssuingSession | null = await this.sessions.describe(
      user.id,
      code.sessionId,
      true,
    );
    if (
      issuing === null ||
      (await store.desktopHandoffs.databaseTime()).getTime() >= code.expiresAt.getTime() ||
      user.deleteAt !== null ||
      !sameMembership(issuing.samlMembership, verified)
    ) {
      return null;
    }
    const session: OpenedSession = await this.opener.open({
      userId: user.id,
      persistent: true,
      client: input.client,
      authentication: null,
      newDeviceNotice: toNewDeviceNotice(user),
      startingMembership: issuing.membership,
      ...(issuing.samlMembership === null
        ? {}
        : {
            samlMembership: issuing.samlMembership,
            ...(issuing.samlLinkId === null ? {} : { samlLinkId: issuing.samlLinkId }),
          }),
    });
    return { session, user: toAccountView(user) };
  }

  /**
   * Method liveMemberId
   *
   * @description
   * Reads, outside any transaction, the member organization-service holds for the account in the
   * organization: its id, or `null` for a confirmed absence.
   *
   * @param {string} organizationId - The organization of the SAML source.
   * @param {string} userId - The account.
   * @returns {Promise<string | null>} The member id, or `null`.
   * @throws {MembershipUnverifiable} When it cannot be read.
   */
  private async liveMemberId(organizationId: string, userId: string): Promise<string | null> {
    if (this.memberships === null) {
      throw new MembershipUnverifiable();
    }
    let membership: SamlMembership | null;
    try {
      membership = await this.memberships.find(organizationId, userId);
    } catch {
      throw new MembershipUnverifiable();
    }
    return membership?.organizationId === organizationId ? membership.memberId : null;
  }
  // #endregion
}

/**
 * Function refused
 *
 * @description
 * The single refusal of the redemption.
 *
 * @returns {AccountRefusal} `auth.desktop-handoff-refused`.
 */
function refused(): AccountRefusal {
  return new AccountRefusal({ reason: 'desktop-handoff-refused' });
}

/**
 * Function sameMembership
 *
 * @description
 * Whether two SAML source memberships are the same, `null` included.
 *
 * @param {SamlMembership | null} left - One.
 * @param {SamlMembership | null} right - The other.
 * @returns {boolean} Whether they match.
 */
function sameMembership(left: SamlMembership | null, right: SamlMembership | null): boolean {
  return left?.organizationId === right?.organizationId && left?.memberId === right?.memberId;
}
