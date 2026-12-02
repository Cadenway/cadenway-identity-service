import { FederatedSignInRefusedError } from '../../errors/federated-sign-in/federated-sign-in-refused.error.js';
import { normalizeAccountLabel } from '../../policies/federated-sign-in/account-label.policy.js';
import type { FederatedConnection } from '../../value-objects/federated-sign-in/federated-connection.value-object.js';
import type { FederatedFinishAuthority } from '../../value-objects/federated-sign-in/federated-finish-authority.value-object.js';
import type { FederatedIdentity } from '../../value-objects/federated-sign-in/federated-identity.value-object.js';
import type { FederatedLinkBinding } from '../../value-objects/federated-sign-in/federated-link-binding.value-object.js';
import type { FederatedLinkOutcome } from '../../value-objects/federated-sign-in/federated-link-outcome.value-object.js';
import type { FederatedSignInDecision } from '../../value-objects/federated-sign-in/federated-sign-in-decision.value-object.js';
import type { LinkedFederatedAccount } from '../../value-objects/federated-sign-in/linked-federated-account.value-object.js';
import type { VerifiedFederatedIdentity } from '../../value-objects/federated-sign-in/verified-federated-identity.value-object.js';

const flowLifetimeMs = 10 * 60_000;
const receiptLifetimeMs = 2 * 60_000;
// A link flow claimed just before its deadline still records its outcome on a receipt within this.
const linkCompletionWindowMs = 2 * 60_000;
const sha256Hex = /^[\da-f]{64}$/u;
const supportedProviders: readonly FederatedConnection['provider'][] = [
  'google',
  'github',
  'microsoft',
  'gitlab',
  'saml',
];
const linkOutcomeKinds: readonly FederatedLinkOutcome['kind'][] = ['verified', 'denied', 'failed'];
const twoStepDecisions: readonly FederatedFinishAuthority['twoStep'][] = [
  'not-required',
  'trusted-device',
  'challenge-required',
];

/** Inputs created by Identity before redirecting. The raw state and browser secret stay at the boundary. */
interface FederatedFlowIssue {
  // #region Properties
  /** Stable flow identifier supplied by the persistence boundary. */
  readonly id: string;
  readonly connection: FederatedConnection;
  readonly stateHash: string;
  readonly browserBindingHash: string;
  readonly persistent: boolean;

  /**
   * Present only for a flow of intent `link`, bound to the account and session that started it.
   * Absent for a sign-in flow, as every flow stored before linking existed.
   */
  readonly link?: FederatedLinkBinding;
  // #endregion
}

/** The original callback credentials, hashed at the boundary. */
interface FederatedCallbackBinding {
  // #region Properties
  /** Provider selected by the callback route. */
  readonly provider: FederatedConnection['provider'];
  readonly stateHash: string;
  readonly browserBindingHash: string;
  // #endregion
}

interface ReceiptLifetime {
  // #region Properties
  /** Digest of the one-use receipt; the receipt itself never reaches storage. */
  readonly receiptHash: string;
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly redeemedAtMs: number | null;
  // #endregion
}

interface SignInContinuation extends ReceiptLifetime {
  // #region Properties
  /** Verified identity against which the current account link is checked. */
  readonly identity: FederatedIdentity;
  readonly linkId: string;
  readonly userId: string;

  /** Membership proved at the SAML callback. Legacy receipts carry no usable membership proof. */
  readonly memberId?: string;
  // #endregion
}

interface LinkContinuation extends ReceiptLifetime {
  // #region Properties
  /** What the callback recorded for the link finish to report. */
  readonly outcome: FederatedLinkOutcome;
  // #endregion
}

type Continuation = SignInContinuation | LinkContinuation;

type FlowPhase =
  | { readonly kind: 'open' }
  | { readonly kind: 'claimed'; readonly claimedAtMs: number }
  | {
      readonly kind: 'complete';
      readonly claimedAtMs: number;
      readonly continuation: Continuation;
    };

/** Restorable state for atomic transitions; timestamps are milliseconds since the Unix epoch. */
export interface FederatedSignInFlowState extends FederatedFlowIssue {
  // #region Properties
  /** Instant when Identity issued the browser-bound flow. */
  readonly issuedAtMs: number;
  readonly expiresAtMs: number;
  readonly phase: FlowPhase;
  // #endregion
}

/** The consumed state to save and the decision to apply within the same transaction. */
interface FederatedSignInRedemption {
  // #region Properties
  /** The state to persist even when the current authority refuses sign-in. */
  readonly flow: FederatedSignInFlow;
  readonly decision: FederatedSignInDecision;
  // #endregion
}

/** The consumed link receipt to save and the outcome its finish reports. */
interface FederatedLinkRedemption {
  // #region Properties
  /** The state to persist whatever the finish answers. */
  readonly flow: FederatedSignInFlow;
  readonly outcome: FederatedLinkOutcome;
  // #endregion
}

/** What a link callback learned from the provider, before it is recorded on the receipt. */
type FederatedLinkResponse =
  | { readonly kind: 'verified'; readonly proof: VerifiedFederatedIdentity }
  | { readonly kind: 'denied' }
  | { readonly kind: 'failed' };

function isStoredLabel(value: unknown): boolean {
  return value === undefined || value === null || normalizeAccountLabel(value as string) === value;
}

function isLinkContinuation(continuation: Continuation): continuation is LinkContinuation {
  return 'outcome' in continuation;
}

/**
 * The end of the receipt issuance of a claimed flow: its deadline, or for a flow of intent `link`,
 * at least two minutes after the claim, so a callback that claimed it just before the deadline still
 * issues the receipt its link finish reports (`completeOAuthSignInInternal`).
 */
function completionDeadline(
  link: FederatedLinkBinding | undefined,
  expiresAtMs: number,
  claimedAtMs: number,
): number {
  return link === undefined
    ? expiresAtMs
    : Math.max(expiresAtMs, claimedAtMs + linkCompletionWindowMs);
}

function timeWithin(value: number, start: number, end: number): boolean {
  return Number.isSafeInteger(value) && value >= start && value < end;
}

function validLifetime(start: number, end: number, limit: number): boolean {
  return (
    Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start && end - start <= limit
  );
}

function isSameConnection(expected: FederatedConnection, proved: FederatedConnection): boolean {
  return (
    expected.provider === proved.provider &&
    expected.issuer === proved.issuer &&
    (expected.provider !== 'saml' ||
      (proved.provider === 'saml' &&
        expected.organizationId === proved.organizationId &&
        expected.connectionId === proved.connectionId))
  );
}

function isExistingLink(
  link: LinkedFederatedAccount | null,
  identity: FederatedIdentity,
): link is LinkedFederatedAccount {
  return (
    link !== null &&
    link.status === 'active' &&
    link.id.trim().length > 0 &&
    link.userId.trim().length > 0 &&
    isSameConnection(identity, link.identity) &&
    link.identity.subject === identity.subject
  );
}

function identityOf(connection: FederatedConnection, subject: string): FederatedIdentity {
  const { provider, issuer } = connection;
  return provider === 'saml'
    ? {
        provider,
        issuer,
        organizationId: connection.organizationId,
        connectionId: connection.connectionId,
        subject,
      }
    : { provider, issuer, subject };
}

// Copy allowed fields so a caller cannot inadvertently persist additional provider credentials.
function persistedPhase(phase: FlowPhase): FlowPhase {
  if (phase.kind === 'open') return { kind: 'open' };
  const claimedAtMs = phase.claimedAtMs;
  if (phase.kind === 'claimed') return { kind: 'claimed', claimedAtMs };
  const { receiptHash, issuedAtMs, expiresAtMs, redeemedAtMs } = phase.continuation;
  const lifetime = { receiptHash, issuedAtMs, expiresAtMs, redeemedAtMs };
  if (isLinkContinuation(phase.continuation)) {
    const { outcome } = phase.continuation;
    return {
      kind: 'complete',
      claimedAtMs,
      continuation: {
        outcome:
          outcome.kind === 'verified'
            ? {
                kind: 'verified',
                identity: identityOf(outcome.identity, outcome.identity.subject),
                accountLabel: outcome.accountLabel,
              }
            : { kind: outcome.kind },
        ...lifetime,
      },
    };
  }
  const { identity, linkId, userId, memberId } = phase.continuation;
  return {
    kind: 'complete',
    claimedAtMs,
    continuation: {
      identity: identityOf(identity, identity.subject),
      linkId,
      userId,
      ...(memberId === undefined ? {} : { memberId }),
      ...lifetime,
    },
  };
}

function isValidContinuation(
  connection: FederatedConnection,
  link: FederatedLinkBinding | undefined,
  continuation: Continuation,
): boolean {
  if (isLinkContinuation(continuation)) {
    const { outcome } = continuation;
    if (link === undefined || !linkOutcomeKinds.includes(outcome.kind)) return false;
    if (outcome.kind !== 'verified') return true;
    return (
      isSameConnection(connection, outcome.identity) &&
      outcome.identity.subject.trim().length > 0 &&
      isStoredLabel(outcome.accountLabel)
    );
  }
  return (
    link === undefined &&
    isSameConnection(connection, continuation.identity) &&
    continuation.identity.subject.trim().length > 0 &&
    continuation.linkId.trim().length > 0 &&
    continuation.userId.trim().length > 0 &&
    (continuation.memberId === undefined ||
      (connection.provider === 'saml' && continuation.memberId.trim().length > 0))
  );
}

/**
 * One federated sign-in as defined by the start, OAuth/SAML callback and finish operations in
 * `openapi/internal/identity-service.yaml`. The persisted claim precedes provider I/O. The finish
 * transaction consumes its receipt while applying the current local sign-in decision.
 */
export class FederatedSignInFlow {
  // #region Properties
  /** The state for persistence, detached from the aggregate. */
  public get snapshot(): FederatedSignInFlowState {
    return structuredClone(this.state);
  }

  /** The intent fixed at the start: `link` for a flow bound to an account and session. */
  public get intent(): 'sign-in' | 'link' {
    return this.state.link === undefined ? 'sign-in' : 'link';
  }

  /**
   * Until when the flow must be kept, in milliseconds since the epoch, for the expiry cleanup: its
   * deadline while open, the end of its receipt issuance once claimed, then the later of its deadline
   * and the end of its receipt.
   */
  public get retainUntilMs(): number {
    const { phase, expiresAtMs, link } = this.state;
    if (phase.kind === 'open') return expiresAtMs;
    if (phase.kind === 'claimed') return completionDeadline(link, expiresAtMs, phase.claimedAtMs);
    return Math.max(expiresAtMs, phase.continuation.expiresAtMs);
  }
  // #endregion

  // #region Constructor
  /** Accepts only a checked, detached state. */
  private constructor(private readonly state: FederatedSignInFlowState) {}
  // #endregion

  // #region Methods
  /** Issues a browser-bound state that is valid for ten minutes. */
  public static issue(input: FederatedFlowIssue, now: Date): FederatedSignInFlow {
    const issuedAtMs = now.getTime();
    return this.restore({
      ...input,
      issuedAtMs,
      expiresAtMs: issuedAtMs + flowLifetimeMs,
      phase: { kind: 'open' },
    });
  }

  /** Refuses malformed persisted credentials, phases or lifetimes. */
  public static restore(state: FederatedSignInFlowState): FederatedSignInFlow {
    const {
      id,
      connection,
      issuedAtMs,
      expiresAtMs,
      phase,
      stateHash,
      browserBindingHash,
      persistent,
      link,
    } = state;
    const { provider, issuer } = connection;
    if (
      (link !== undefined &&
        (provider === 'saml' ||
          link.userId.trim().length === 0 ||
          link.sessionId.trim().length === 0)) ||
      id.trim().length === 0 ||
      !sha256Hex.test(stateHash) ||
      !sha256Hex.test(browserBindingHash) ||
      stateHash === browserBindingHash ||
      typeof persistent !== 'boolean' ||
      !supportedProviders.includes(provider) ||
      issuer.trim().length === 0 ||
      (provider === 'saml' &&
        (connection.organizationId.trim().length === 0 ||
          connection.connectionId.trim().length === 0)) ||
      !validLifetime(issuedAtMs, expiresAtMs, flowLifetimeMs) ||
      (phase.kind !== 'open' && !timeWithin(phase.claimedAtMs, issuedAtMs, expiresAtMs))
    ) {
      throw new FederatedSignInRefusedError();
    }
    if (phase.kind === 'complete') {
      const receipt = phase.continuation;
      if (
        !sha256Hex.test(receipt.receiptHash) ||
        receipt.receiptHash === stateHash ||
        receipt.receiptHash === browserBindingHash ||
        !isValidContinuation(connection, link, receipt) ||
        !timeWithin(
          receipt.issuedAtMs,
          phase.claimedAtMs,
          completionDeadline(link, expiresAtMs, phase.claimedAtMs),
        ) ||
        !validLifetime(receipt.issuedAtMs, receipt.expiresAtMs, receiptLifetimeMs) ||
        (receipt.redeemedAtMs !== null &&
          !timeWithin(receipt.redeemedAtMs, receipt.issuedAtMs, receipt.expiresAtMs))
      ) {
        throw new FederatedSignInRefusedError();
      }
    }
    return new FederatedSignInFlow({
      id,
      connection:
        provider === 'saml'
          ? {
              provider,
              issuer,
              organizationId: connection.organizationId,
              connectionId: connection.connectionId,
            }
          : { provider, issuer },
      stateHash,
      browserBindingHash,
      persistent,
      ...(link === undefined ? {} : { link: { userId: link.userId, sessionId: link.sessionId } }),
      issuedAtMs,
      expiresAtMs,
      phase: persistedPhase(phase),
    });
  }

  /** Claims once for this provider and browser, even when the provider later refuses the login. */
  public claim(callback: FederatedCallbackBinding, now: Date): FederatedSignInFlow {
    const claimedAtMs = now.getTime();
    const { connection, phase, issuedAtMs, expiresAtMs, stateHash, browserBindingHash } =
      this.state;
    if (
      phase.kind !== 'open' ||
      callback.provider !== connection.provider ||
      callback.stateHash !== stateHash ||
      callback.browserBindingHash !== browserBindingHash ||
      !timeWithin(claimedAtMs, issuedAtMs, expiresAtMs)
    ) {
      throw new FederatedSignInRefusedError();
    }
    return FederatedSignInFlow.restore({ ...this.state, phase: { kind: 'claimed', claimedAtMs } });
  }

  /**
   * Replaces the receipt of a completed flow for its callback retried by the same provider, state
   * and browser while that receipt is unredeemed and unexpired (`completeOAuthSignInInternal`): the
   * gateway may give up on an answer whose receipt committed (review of
   * Cadenway/cadenway-identity-service#54). The outcome, the issue and the expiry stay those of the
   * first receipt, which stops redeeming.
   */
  public reissueReceipt(
    callback: FederatedCallbackBinding,
    receiptHash: string,
    now: Date,
  ): FederatedSignInFlow {
    const { connection, phase, stateHash, browserBindingHash } = this.state;
    if (
      phase.kind !== 'complete' ||
      callback.provider !== connection.provider ||
      callback.stateHash !== stateHash ||
      callback.browserBindingHash !== browserBindingHash ||
      phase.continuation.redeemedAtMs !== null ||
      !timeWithin(now.getTime(), phase.continuation.issuedAtMs, phase.continuation.expiresAtMs) ||
      !sha256Hex.test(receiptHash) ||
      receiptHash === phase.continuation.receiptHash
    ) {
      throw new FederatedSignInRefusedError();
    }
    return FederatedSignInFlow.restore({
      ...this.state,
      phase: { ...phase, continuation: { ...phase.continuation, receiptHash } },
    });
  }

  /** Issues one two-minute receipt for a verified provider proof and its existing account link. */
  public complete(
    proof: VerifiedFederatedIdentity,
    link: LinkedFederatedAccount | null,
    receiptHash: string,
    now: Date,
    memberId?: string,
  ): FederatedSignInFlow {
    const { connection, phase, expiresAtMs } = this.state;
    const issuedAtMs = now.getTime();
    const identity = identityOf(connection, proof.subject);
    if (
      this.state.link !== undefined ||
      phase.kind !== 'claimed' ||
      !timeWithin(issuedAtMs, phase.claimedAtMs, expiresAtMs) ||
      !isSameConnection(connection, proof.connection) ||
      !isExistingLink(link, identity) ||
      (connection.provider === 'saml' && memberId === undefined)
    ) {
      throw new FederatedSignInRefusedError();
    }
    return FederatedSignInFlow.restore({
      ...this.state,
      phase: {
        kind: 'complete',
        claimedAtMs: phase.claimedAtMs,
        continuation: {
          identity,
          linkId: link.id,
          userId: link.userId,
          ...(memberId === undefined ? {} : { memberId }),
          receiptHash,
          issuedAtMs,
          expiresAtMs: issuedAtMs + receiptLifetimeMs,
          redeemedAtMs: null,
        },
      },
    });
  }

  /**
   * Issues the two-minute receipt of a claimed flow of intent `link` whatever the provider
   * answered: a verified identity with its display label, a denial, or a response that did not
   * verify or an unavailable provider (`completeOAuthSignInInternal`, "Sign-in providers"). No
   * account link is required: the link finish decides.
   */
  public completeLink(
    response: FederatedLinkResponse,
    receiptHash: string,
    now: Date,
  ): FederatedSignInFlow {
    const { connection, phase, expiresAtMs, link } = this.state;
    const issuedAtMs = now.getTime();
    if (
      link === undefined ||
      phase.kind !== 'claimed' ||
      !timeWithin(
        issuedAtMs,
        phase.claimedAtMs,
        completionDeadline(link, expiresAtMs, phase.claimedAtMs),
      ) ||
      (response.kind === 'verified' && !isSameConnection(connection, response.proof.connection))
    ) {
      throw new FederatedSignInRefusedError();
    }
    const outcome: FederatedLinkOutcome =
      response.kind === 'verified'
        ? {
            kind: 'verified',
            identity: identityOf(connection, response.proof.subject),
            accountLabel: normalizeAccountLabel(response.proof.accountLabel),
          }
        : { kind: response.kind };
    return FederatedSignInFlow.restore({
      ...this.state,
      phase: {
        kind: 'complete',
        claimedAtMs: phase.claimedAtMs,
        continuation: {
          outcome,
          receiptHash,
          issuedAtMs,
          expiresAtMs: issuedAtMs + receiptLifetimeMs,
          redeemedAtMs: null,
        },
      },
    });
  }

  /**
   * Consumes an unexpired link receipt once for the account and session that started the flow and
   * returns its recorded outcome (`finishSignInProviderLinkInternal`). A sign-in receipt, another
   * account or session, or a used, unknown or expired receipt is refused without consuming it.
   */
  public redeemLink(
    receiptHash: string,
    binding: FederatedLinkBinding,
    now: Date,
  ): FederatedLinkRedemption {
    const { phase, link } = this.state;
    const redeemedAtMs = now.getTime();
    if (
      link?.userId !== binding.userId ||
      link.sessionId !== binding.sessionId ||
      phase.kind !== 'complete' ||
      !isLinkContinuation(phase.continuation) ||
      phase.continuation.receiptHash !== receiptHash ||
      phase.continuation.redeemedAtMs !== null ||
      !timeWithin(redeemedAtMs, phase.continuation.issuedAtMs, phase.continuation.expiresAtMs)
    ) {
      throw new FederatedSignInRefusedError();
    }
    const receipt = phase.continuation;
    const flow = FederatedSignInFlow.restore({
      ...this.state,
      phase: { ...phase, continuation: { ...receipt, redeemedAtMs } },
    });
    return { flow, outcome: receipt.outcome };
  }

  /** Consumes a matching receipt once, including when current account policy returns a refusal. */
  public redeem(
    receiptHash: string,
    current: FederatedFinishAuthority,
    now: Date,
  ): FederatedSignInRedemption {
    const { phase } = this.state;
    const redeemedAtMs = now.getTime();
    if (
      phase.kind !== 'complete' ||
      isLinkContinuation(phase.continuation) ||
      phase.continuation.receiptHash !== receiptHash ||
      phase.continuation.redeemedAtMs !== null ||
      !timeWithin(redeemedAtMs, phase.continuation.issuedAtMs, phase.continuation.expiresAtMs)
    ) {
      throw new FederatedSignInRefusedError();
    }
    const receipt = phase.continuation;
    const flow = FederatedSignInFlow.restore({
      ...this.state,
      phase: { ...phase, continuation: { ...receipt, redeemedAtMs } },
    });
    return { flow, decision: this.decide(receipt, current) };
  }

  /** Revalidates the same link and account, bound membership and applicable two-step policy. */
  private decide(
    receipt: SignInContinuation,
    current: FederatedFinishAuthority,
  ): FederatedSignInDecision {
    const { connection } = this.state;
    const organizationId = connection.provider === 'saml' ? connection.organizationId : null;
    if (
      !isExistingLink(current.link, receipt.identity) ||
      current.link.id !== receipt.linkId ||
      current.link.userId !== receipt.userId ||
      current.account?.id !== receipt.userId ||
      !current.account.enabled ||
      !current.maySignIn ||
      !twoStepDecisions.includes(current.twoStep) ||
      (organizationId !== null &&
        (receipt.memberId === undefined ||
          current.activeMembership?.organizationId !== organizationId ||
          current.activeMembership.userId !== receipt.userId ||
          current.activeMembership.memberId !== receipt.memberId))
    ) {
      return { kind: 'refused' };
    }
    return {
      kind: current.twoStep === 'challenge-required' ? 'challenge' : 'session',
      userId: receipt.userId,
      organizationId,
      persistent: this.state.persistent,
      audit: { flowId: this.state.id, linkId: receipt.linkId, provider: connection.provider },
    };
  }
  // #endregion
}
