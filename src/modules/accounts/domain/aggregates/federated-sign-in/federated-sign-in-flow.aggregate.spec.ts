import { describe, expect, it } from 'vitest';

import { FederatedSignInRefusedError } from '../../errors/federated-sign-in/federated-sign-in-refused.error.js';
import type { FederatedConnection } from '../../value-objects/federated-sign-in/federated-connection.value-object.js';
import type { FederatedFinishAuthority } from '../../value-objects/federated-sign-in/federated-finish-authority.value-object.js';
import type { LinkedFederatedAccount } from '../../value-objects/federated-sign-in/linked-federated-account.value-object.js';
import { FederatedSignInFlow } from './federated-sign-in-flow.aggregate.js';
import type { FederatedSignInFlowState } from './federated-sign-in-flow.aggregate.js';

const camilleId = '01938f6e-8a42-7d5b-b2c9-5e1f3a6d9c24';
const memberId = '01938f6e-0000-7000-8000-000000000078';
const atelierNordId = '01938f6e-6d1a-7c3e-9a51-2f0c4b8d7e10';
const anotherOrganizationId = '01938f6e-0000-7000-8000-000000000002';
const startedAt = new Date('2026-11-21T12:00:00Z');
const checkedAt = new Date('2026-11-21T12:01:00Z');
const stateHash = 'a'.repeat(64);
const browserBindingHash = 'b'.repeat(64);
const receiptHash = 'c'.repeat(64);
const flowId = 'federated-flow';
const subject = 'stable-subject';
const google = { provider: 'google', issuer: 'https://issuer.example' } as const;
const saml = {
  provider: 'saml',
  issuer: 'https://sso.atelier-nord.example',
  organizationId: atelierNordId,
  connectionId: 'atelier-nord-saml',
} as const;

function start(connection: FederatedConnection = google): FederatedSignInFlow {
  return FederatedSignInFlow.issue(
    { id: flowId, connection, stateHash, browserBindingHash, persistent: true },
    startedAt,
  );
}

function linkedAccount(connection: FederatedConnection = google): LinkedFederatedAccount {
  return {
    id: 'link',
    userId: camilleId,
    identity: { ...connection, subject },
    status: 'active',
  };
}

function complete(connection: FederatedConnection = google): FederatedSignInFlow {
  return start(connection)
    .claim({ provider: connection.provider, stateHash, browserBindingHash }, checkedAt)
    .complete(
      { connection, subject },
      linkedAccount(connection),
      receiptHash,
      checkedAt,
      connection.provider === 'saml' ? memberId : undefined,
    );
}

function authority(connection: FederatedConnection = google): FederatedFinishAuthority {
  return {
    account: { id: camilleId, enabled: true },
    link: linkedAccount(connection),
    activeMembership:
      connection.provider === 'saml'
        ? { userId: camilleId, organizationId: connection.organizationId, memberId }
        : null,
    maySignIn: true,
    twoStep: 'not-required',
  };
}

describe('FederatedSignInFlow', () => {
  it('claims an unexpired state only for the original provider and browser', () => {
    const flow = start();
    const input = { provider: 'google', stateHash, browserBindingHash } as const;
    expect(() => flow.claim({ ...input, provider: 'github' }, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => flow.claim({ ...input, browserBindingHash: 'd'.repeat(64) }, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => flow.claim({ ...input, stateHash: 'd'.repeat(64) }, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    const claimed = flow.claim(input, checkedAt);
    expect(claimed.snapshot.phase).toEqual({ kind: 'claimed', claimedAtMs: checkedAt.getTime() });
    expect(() => restore(claimed).claim(input, checkedAt)).toThrow(FederatedSignInRefusedError);
  });

  it('refuses claim at the ten-minute deadline and before issue', () => {
    const input = { provider: 'google', stateHash, browserBindingHash } as const;
    expect(() => start().claim(input, new Date('2026-11-21T12:10:00Z'))).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => start().claim(input, new Date('2026-11-21T11:59:59Z'))).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('requires an existing exact provider, issuer and subject link to issue a receipt', () => {
    const flow = start().claim({ provider: 'google', stateHash, browserBindingHash }, checkedAt);
    const proof = { connection: google, subject };
    const link = linkedAccount();
    for (const candidate of [
      null,
      { ...link, status: 'revoked' as const },
      { ...link, identity: { ...link.identity, provider: 'github' as const } },
      { ...link, identity: { ...link.identity, issuer: google.issuer.toUpperCase() } },
      { ...link, identity: { ...link.identity, subject: subject.toUpperCase() } },
    ]) {
      expect(() => flow.complete(proof, candidate, receiptHash, checkedAt)).toThrow(
        FederatedSignInRefusedError,
      );
    }
    expect(() => start().complete(proof, link, receiptHash, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    const completed = flow.complete(proof, link, receiptHash, checkedAt);
    expect(() => restore(completed).complete(proof, link, receiptHash, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('requires a verified SAML proof from the exact connection chosen at start', () => {
    const flow = start(saml).claim({ provider: 'saml', stateHash, browserBindingHash }, checkedAt);
    for (const connection of [
      { ...saml, connectionId: 'another-connection' },
      { ...saml, organizationId: anotherOrganizationId },
      { ...saml, issuer: 'https://different-issuer.example' },
    ]) {
      expect(() =>
        flow.complete(
          { connection, subject },
          linkedAccount(saml),
          receiptHash,
          checkedAt,
          memberId,
        ),
      ).toThrow(FederatedSignInRefusedError);
    }
  });

  it('requires a SAML account link in the same organization and connection at completion and redemption', () => {
    const claimed = start(saml).claim(
      { provider: 'saml', stateHash, browserBindingHash },
      checkedAt,
    );
    const flow = complete(saml);
    for (const other of [
      { ...saml, organizationId: anotherOrganizationId },
      { ...saml, connectionId: 'another-connection' },
    ]) {
      const link = linkedAccount(other);
      expect(() =>
        claimed.complete({ connection: saml, subject }, link, receiptHash, checkedAt, memberId),
      ).toThrow(FederatedSignInRefusedError);
      expect(flow.redeem(receiptHash, { ...authority(saml), link }, checkedAt).decision).toEqual({
        kind: 'refused',
      });
    }
  });

  it('refuses to restore a legacy SAML receipt whose link identity has no authority scope', () => {
    const state = complete(saml).snapshot;
    if (state.phase.kind !== 'complete' || !('identity' in state.phase.continuation)) {
      throw new Error('Expected a SAML continuation.');
    }
    Reflect.deleteProperty(state.phase.continuation.identity, 'organizationId');
    Reflect.deleteProperty(state.phase.continuation.identity, 'connectionId');
    expect(() => FederatedSignInFlow.restore(state)).toThrow(FederatedSignInRefusedError);
  });

  it('redeems once with the original persistence choice and explicit two-step decision', () => {
    const flow = complete();
    const current = authority();
    expect(flow.redeem(receiptHash, current, checkedAt).decision).toEqual({
      kind: 'session',
      userId: camilleId,
      organizationId: null,
      persistent: true,
      audit: { flowId, linkId: 'link', provider: 'google' },
    });
    expect(
      flow.redeem(receiptHash, { ...current, twoStep: 'trusted-device' }, checkedAt).decision.kind,
    ).toBe('session');
    const result = flow.redeem(
      receiptHash,
      { ...current, twoStep: 'challenge-required' },
      checkedAt,
    );
    expect(result.decision).toMatchObject({
      kind: 'challenge',
      userId: camilleId,
      persistent: true,
    });
    expect(() => restore(result.flow).redeem(receiptHash, current, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('refuses an incorrect receipt digest or receipt at its two-minute deadline', () => {
    const flow = complete();
    expect(() => flow.redeem('e'.repeat(64), authority(), checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => flow.redeem(receiptHash, authority(), new Date('2026-11-21T12:03:00Z'))).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('consumes a valid receipt even if current linked account authority refuses sign-in', () => {
    const flow = complete();
    const current = authority();
    for (const changed of [
      { ...current, link: null },
      { ...current, link: { ...linkedAccount(), status: 'revoked' as const } },
      { ...current, link: { ...linkedAccount(), id: 'replacement-link' } },
      { ...current, account: { id: camilleId, enabled: false } },
      { ...current, account: { id: 'different-account', enabled: true } },
      { ...current, maySignIn: false },
    ]) {
      const result = flow.redeem(receiptHash, changed, checkedAt);
      expect(result.decision).toEqual({ kind: 'refused' });
      expect(() => restore(result.flow).redeem(receiptHash, current, checkedAt)).toThrow(
        FederatedSignInRefusedError,
      );
    }
  });

  it('refuses sign-in if authority supplies no two-step decision', () => {
    const incomplete = authority();
    Reflect.deleteProperty(incomplete, 'twoStep');
    expect(complete().redeem(receiptHash, incomplete, checkedAt).decision).toEqual({
      kind: 'refused',
    });
  });

  it('requires the exact live membership generation for the same SAML account and organization', () => {
    const flow = complete(saml);
    const current = authority(saml);
    expect(flow.redeem(receiptHash, current, checkedAt).decision).toMatchObject({
      kind: 'session',
      organizationId: atelierNordId,
    });
    for (const activeMembership of [
      null,
      { userId: camilleId, organizationId: anotherOrganizationId, memberId },
      { userId: 'different-account', organizationId: atelierNordId, memberId },
      { userId: camilleId, organizationId: atelierNordId, memberId: 'a-rejoined-membership' },
    ]) {
      expect(
        flow.redeem(receiptHash, { ...current, activeMembership }, checkedAt).decision,
      ).toEqual({
        kind: 'refused',
      });
    }
  });

  it('does not issue a new SAML receipt or redeem an old one without a bound membership', () => {
    const flow = start(saml).claim({ provider: 'saml', stateHash, browserBindingHash }, checkedAt);
    expect(() =>
      flow.complete({ connection: saml, subject }, linkedAccount(saml), receiptHash, checkedAt),
    ).toThrow(FederatedSignInRefusedError);

    const oldState = complete(saml).snapshot;
    if (oldState.phase.kind !== 'complete') throw new Error('Expected a SAML continuation.');
    Reflect.deleteProperty(oldState.phase.continuation, 'memberId');
    expect(
      FederatedSignInFlow.restore(oldState).redeem(receiptHash, authority(saml), checkedAt)
        .decision,
    ).toEqual({ kind: 'refused' });
  });

  it('refuses invalid stored lifetimes and raw credentials', () => {
    const stored = start().snapshot;
    expect(() =>
      FederatedSignInFlow.restore({ ...stored, expiresAtMs: stored.expiresAtMs + 1 }),
    ).toThrow(FederatedSignInRefusedError);
    expect(() => FederatedSignInFlow.restore({ ...stored, stateHash: 'raw-state' })).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('keeps only authorized persistence fields when callers carry provider or browser data', () => {
    const stored = start().snapshot;
    const candidate = {
      ...stored,
      connection: { ...google, providerCredential: 'synthetic-provider-fixture' },
      rawBrowserBinding: 'synthetic-browser-fixture',
    };
    expect(FederatedSignInFlow.restore(candidate).snapshot).toEqual(stored);
  });

  it('requires distinct state, browser binding and receipt credentials', () => {
    const stored = start().snapshot;
    expect(() => FederatedSignInFlow.restore({ ...stored, browserBindingHash: stateHash })).toThrow(
      FederatedSignInRefusedError,
    );
    const claimed = start().claim({ provider: 'google', stateHash, browserBindingHash }, checkedAt);
    for (const reusedHash of [stateHash, browserBindingHash]) {
      expect(() =>
        claimed.complete({ connection: google, subject }, linkedAccount(), reusedHash, checkedAt),
      ).toThrow(FederatedSignInRefusedError);
    }
  });
});

describe('FederatedSignInFlow of intent link', () => {
  const github = { provider: 'github', issuer: 'https://github.com' } as const;
  const binding = { userId: camilleId, sessionId: '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60' };
  const claimInput = { provider: 'github', stateHash, browserBindingHash } as const;

  function startLink(): FederatedSignInFlow {
    return FederatedSignInFlow.issue(
      {
        id: flowId,
        connection: github,
        stateHash,
        browserBindingHash,
        persistent: false,
        link: binding,
      },
      startedAt,
    );
  }

  function verified(label: string | null = '@cmartin'): FederatedSignInFlow {
    return startLink()
      .claim(claimInput, checkedAt)
      .completeLink(
        { kind: 'verified', proof: { connection: github, subject, accountLabel: label } },
        receiptHash,
        checkedAt,
      );
  }

  it('still issues the receipt of a link flow claimed just before its deadline, for two minutes', () => {
    const lastMoment = new Date('2026-11-21T12:09:59Z');
    const claimed = startLink().claim(claimInput, lastMoment);
    expect(claimed.retainUntilMs).toBe(new Date('2026-11-21T12:11:59Z').getTime());
    const late = new Date('2026-11-21T12:10:30Z');
    const completed = restore(claimed).completeLink({ kind: 'failed' }, receiptHash, late);
    expect(restore(completed).snapshot.phase).toMatchObject({
      continuation: { outcome: { kind: 'failed' }, issuedAtMs: late.getTime() },
    });
    expect(completed.retainUntilMs).toBe(new Date('2026-11-21T12:12:30Z').getTime());
    expect(() =>
      claimed.completeLink({ kind: 'failed' }, receiptHash, new Date('2026-11-21T12:11:59Z')),
    ).toThrow(FederatedSignInRefusedError);
    expect(() => startLink().claim(claimInput, new Date('2026-11-21T12:10:00Z'))).toThrow(
      FederatedSignInRefusedError,
    );
    const signIn = start().claim({ provider: 'google', stateHash, browserBindingHash }, lastMoment);
    expect(signIn.retainUntilMs).toBe(signIn.snapshot.expiresAtMs);
    expect(() =>
      signIn.complete({ connection: google, subject }, linkedAccount(), receiptHash, late),
    ).toThrow(FederatedSignInRefusedError);
  });

  it('keeps its intent and binding through persistence', () => {
    const flow = restore(startLink());
    expect(flow.intent).toBe('link');
    expect(flow.snapshot.link).toEqual(binding);
    expect(start().intent).toBe('sign-in');
    expect(start().snapshot).not.toHaveProperty('link');
  });

  it('records a verified identity with its label, a denial or a failure on its receipt', () => {
    expect(restore(verified()).snapshot.phase).toMatchObject({
      kind: 'complete',
      continuation: {
        outcome: {
          kind: 'verified',
          identity: { ...github, subject },
          accountLabel: '@cmartin',
        },
        receiptHash,
        redeemedAtMs: null,
      },
    });
    for (const kind of ['denied', 'failed'] as const) {
      const flow = startLink()
        .claim(claimInput, checkedAt)
        .completeLink({ kind }, receiptHash, checkedAt);
      expect(restore(flow).snapshot.phase).toMatchObject({
        continuation: { outcome: { kind } },
      });
    }
  });

  it('records no label that the contract would refuse', () => {
    for (const label of ['', 'x'.repeat(255), 'line\nbreak']) {
      expect(verified(label).snapshot.phase).toMatchObject({
        continuation: { outcome: { accountLabel: null } },
      });
    }
  });

  it('never issues a sign-in receipt for a link flow, nor a link receipt for a sign-in flow', () => {
    const claimed = startLink().claim(claimInput, checkedAt);
    expect(() =>
      claimed.complete(
        { connection: github, subject },
        linkedAccount(github),
        receiptHash,
        checkedAt,
      ),
    ).toThrow(FederatedSignInRefusedError);
    const signIn = start().claim({ provider: 'google', stateHash, browserBindingHash }, checkedAt);
    expect(() => signIn.completeLink({ kind: 'denied' }, receiptHash, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() =>
      claimed.completeLink(
        { kind: 'verified', proof: { connection: google, subject } },
        receiptHash,
        checkedAt,
      ),
    ).toThrow(FederatedSignInRefusedError);
  });

  it('redeems once for the account and session that started it', () => {
    const flow = verified();
    for (const other of [
      { ...binding, userId: 'another-account' },
      { ...binding, sessionId: 'another-session' },
    ]) {
      expect(() => flow.redeemLink(receiptHash, other, checkedAt)).toThrow(
        FederatedSignInRefusedError,
      );
    }
    expect(() => flow.redeemLink('e'.repeat(64), binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => flow.redeemLink(receiptHash, binding, new Date('2026-11-21T12:03:00Z'))).toThrow(
      FederatedSignInRefusedError,
    );
    const redemption = flow.redeemLink(receiptHash, binding, checkedAt);
    expect(redemption.outcome).toEqual({
      kind: 'verified',
      identity: { ...github, subject },
      accountLabel: '@cmartin',
    });
    expect(() => restore(redemption.flow).redeemLink(receiptHash, binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('refuses a link receipt at the sign-in finish and a sign-in receipt at the link finish', () => {
    expect(() => verified().redeem(receiptHash, authority(github), checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => complete().redeemLink(receiptHash, binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('refuses to restore a link binding on SAML or a receipt of the other intent', () => {
    expect(() => FederatedSignInFlow.restore({ ...start(saml).snapshot, link: binding })).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => FederatedSignInFlow.restore({ ...complete().snapshot, link: binding })).toThrow(
      FederatedSignInRefusedError,
    );
    const link = verified().snapshot;
    Reflect.deleteProperty(link, 'link');
    expect(() => FederatedSignInFlow.restore(link)).toThrow(FederatedSignInRefusedError);
  });

  it('keeps sign-in states in the exact shape the previous release restores and compares', () => {
    const labelled = start()
      .claim({ provider: 'google', stateHash, browserBindingHash }, checkedAt)
      .complete(
        { connection: google, subject, accountLabel: 'camille.martin@ateliernord.fr' },
        linkedAccount(),
        receiptHash,
        checkedAt,
      );
    for (const flow of [start(), labelled, complete(saml)]) {
      const stored = flow.snapshot;
      // The previous release copies these members only and compares the copy with the row.
      expect(stored).toStrictEqual(previousReleaseCopy(stored));
    }
    expect(JSON.stringify(labelled.snapshot)).not.toContain('ateliernord');
  });
});

/**
 * The state as `FederatedSignInFlow.restore` of the release before linking rebuilds it (origin/main
 * before Cadenway/cadenway-identity-service#53): any other member is dropped, so its save, which
 * compares the rebuilt state with the stored one, would refuse a state that carries one.
 */
function previousReleaseCopy(state: FederatedSignInFlowState): unknown {
  const { connection, phase } = state;
  const copiedPhase =
    phase.kind === 'open'
      ? { kind: 'open' }
      : phase.kind === 'claimed'
        ? { kind: 'claimed', claimedAtMs: phase.claimedAtMs }
        : !('identity' in phase.continuation)
          ? null
          : {
              kind: 'complete',
              claimedAtMs: phase.claimedAtMs,
              continuation: {
                identity:
                  phase.continuation.identity.provider === 'saml'
                    ? {
                        provider: 'saml',
                        issuer: phase.continuation.identity.issuer,
                        organizationId: phase.continuation.identity.organizationId,
                        connectionId: phase.continuation.identity.connectionId,
                        subject: phase.continuation.identity.subject,
                      }
                    : {
                        provider: phase.continuation.identity.provider,
                        issuer: phase.continuation.identity.issuer,
                        subject: phase.continuation.identity.subject,
                      },
                linkId: phase.continuation.linkId,
                userId: phase.continuation.userId,
                ...(phase.continuation.memberId === undefined
                  ? {}
                  : { memberId: phase.continuation.memberId }),
                receiptHash: phase.continuation.receiptHash,
                issuedAtMs: phase.continuation.issuedAtMs,
                expiresAtMs: phase.continuation.expiresAtMs,
                redeemedAtMs: phase.continuation.redeemedAtMs,
              },
            };
  return {
    id: state.id,
    connection:
      connection.provider === 'saml'
        ? {
            provider: 'saml',
            issuer: connection.issuer,
            organizationId: connection.organizationId,
            connectionId: connection.connectionId,
          }
        : { provider: connection.provider, issuer: connection.issuer },
    stateHash: state.stateHash,
    browserBindingHash: state.browserBindingHash,
    persistent: state.persistent,
    issuedAtMs: state.issuedAtMs,
    expiresAtMs: state.expiresAtMs,
    phase: copiedPhase,
  };
}

function restore(flow: FederatedSignInFlow): FederatedSignInFlow {
  return FederatedSignInFlow.restore(flow.snapshot);
}

describe('FederatedSignInFlow of a re-authentication', () => {
  const binding = { userId: camilleId, sessionId: '019a6a2e-4b1c-7d3e-8f5a-2c9b7e1d4a60' };
  const reauthentication = { ...binding, linkId: 'link', memberId: 'member' };
  const claimInput = { provider: 'saml', stateHash, browserBindingHash } as const;

  function startReauthentication(): FederatedSignInFlow {
    return FederatedSignInFlow.issue(
      {
        id: flowId,
        connection: saml,
        stateHash,
        browserBindingHash,
        persistent: false,
        reauthentication,
      },
      startedAt,
    );
  }

  function answered(
    link: LinkedFederatedAccount = linkedAccount(saml),
    proofSubject: string = subject,
  ): FederatedSignInFlow {
    return startReauthentication()
      .claim(claimInput, checkedAt)
      .completeReauthentication(
        {
          kind: 'verified',
          proof: { connection: saml, subject: proofSubject, accountLabel: null },
          link,
        },
        receiptHash,
        checkedAt,
      );
  }

  it('records verified only for the bound link of the bound account', () => {
    expect(answered().redeemReauthentication(receiptHash, binding, checkedAt)).toMatchObject({
      outcome: 'verified',
      linkId: 'link',
      memberId: 'member',
    });
    for (const flow of [
      answered({ ...linkedAccount(saml), id: 'another-link' }),
      answered({ ...linkedAccount(saml), userId: 'another-account' }),
      answered(linkedAccount(saml), 'another-subject'),
      answered({ ...linkedAccount(saml), status: 'revoked' }),
      startReauthentication()
        .claim(claimInput, checkedAt)
        .completeReauthentication({ kind: 'failed' }, receiptHash, checkedAt),
    ]) {
      expect(flow.redeemReauthentication(receiptHash, binding, checkedAt).outcome).toBe('failed');
    }
  });

  it('consumes the receipt once on every outcome, answering foreign to another account or session', () => {
    const flow = restore(answered());
    for (const other of [
      { ...binding, userId: 'another-account' },
      { ...binding, sessionId: 'another-session' },
    ]) {
      const redemption = flow.redeemReauthentication(receiptHash, other, checkedAt);
      expect(redemption.outcome).toBe('foreign');
      expect(() =>
        restore(redemption.flow).redeemReauthentication(receiptHash, binding, checkedAt),
      ).toThrow(FederatedSignInRefusedError);
    }
    expect(() => flow.redeemReauthentication('e'.repeat(64), binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() =>
      flow.redeemReauthentication(receiptHash, binding, new Date('2026-11-21T12:03:00Z')),
    ).toThrow(FederatedSignInRefusedError);
    const { flow: consumed, outcome } = flow.redeemReauthentication(
      receiptHash,
      binding,
      checkedAt,
    );
    expect(outcome).toBe('verified');
    expect(() => restore(consumed).redeemReauthentication(receiptHash, binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
  });

  it('never serves a re-authentication receipt at the sign-in or link finish, nor theirs here', () => {
    const flow = answered();
    expect(flow.reauthentication).toEqual(reauthentication);
    expect(() => flow.redeem(receiptHash, authority(saml), checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => flow.redeemLink(receiptHash, binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() => complete(saml).redeemReauthentication(receiptHash, binding, checkedAt)).toThrow(
      FederatedSignInRefusedError,
    );
    expect(() =>
      startReauthentication()
        .claim(claimInput, checkedAt)
        .complete(
          { connection: saml, subject },
          linkedAccount(saml),
          receiptHash,
          checkedAt,
          memberId,
        ),
    ).toThrow(FederatedSignInRefusedError);
  });

  it('refuses to restore a re-authentication of a social provider, persistent or bound to a link flow', () => {
    const state = startReauthentication().snapshot;
    for (const invalid of [
      { ...state, connection: google },
      { ...state, persistent: true },
      { ...state, link: binding },
      { ...state, reauthentication: { ...reauthentication, linkId: ' ' } },
      { ...state, reauthentication: { ...reauthentication, memberId: ' ' } },
    ]) {
      expect(() => FederatedSignInFlow.restore(invalid)).toThrow(FederatedSignInRefusedError);
    }
    const receipt = answered().snapshot;
    Reflect.deleteProperty(receipt, 'reauthentication');
    expect(() => FederatedSignInFlow.restore(receipt)).toThrow(FederatedSignInRefusedError);
  });
});
