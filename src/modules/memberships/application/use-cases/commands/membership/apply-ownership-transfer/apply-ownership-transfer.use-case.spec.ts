import { beforeEach, describe, expect, it } from 'vitest';

import { MembershipMismatchError } from '../../../../../domain/errors/membership/membership-mismatch.error.js';
import type { MembershipState } from '../../../../../domain/value-objects/membership/membership-state.value-object.js';
import { ApplyMembershipChange } from '../apply-membership-change/apply-membership-change.use-case.js';
import { InMemoryDeletedOrganizations, InMemoryMemberships } from '../memberships.fixture.js';
import type { ApplyOwnershipTransferInput } from './apply-ownership-transfer.input.js';
import { ApplyOwnershipTransfer } from './apply-ownership-transfer.use-case.js';

const ATELIER_NORD = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f';
const CAMILLE = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';
const INES = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b31';
const CAMILLE_MEMBER = '019a6b10-0000-7000-8000-000000000001';
const INES_MEMBER = '019a6b10-0000-7000-8000-000000000002';
const TRANSFERRED_AT = new Date('2026-11-09T10:30:00Z');

/**
 * Builds the transfer of Atelier Nord from Camille Martin to Inès Robert.
 *
 * @param newOwnerVersion - Version of the membership of Inès after the transfer.
 * @param previousOwnerVersion - Version of the membership of Camille after the transfer.
 * @returns The input of the use case.
 */
function transfer(
  newOwnerVersion: number,
  previousOwnerVersion: number,
): ApplyOwnershipTransferInput {
  return {
    organizationId: ATELIER_NORD,
    newOwner: { memberId: INES_MEMBER, userId: INES, membershipVersion: newOwnerVersion },
    previousOwner: {
      memberId: CAMILLE_MEMBER,
      userId: CAMILLE,
      membershipVersion: previousOwnerVersion,
    },
    occurredAt: TRANSFERRED_AT,
  };
}

/**
 * Builds a stored membership of Atelier Nord.
 *
 * @param id - Its id.
 * @param userId - Its account.
 * @param role - Its role.
 * @param version - Its version.
 * @returns The stored state.
 */
function stored(
  id: string,
  userId: string,
  role: MembershipState['role'],
  version: number,
): MembershipState {
  return { id, organizationId: ATELIER_NORD, userId, role, version, removedAt: null };
}

describe('ApplyOwnershipTransfer', () => {
  let store: InMemoryMemberships;
  let apply: ApplyOwnershipTransfer;

  beforeEach(() => {
    store = new InMemoryMemberships();
    apply = new ApplyOwnershipTransfer(store, new InMemoryDeletedOrganizations(store));
    store.rows.set(CAMILLE_MEMBER, stored(CAMILLE_MEMBER, CAMILLE, 'owner', 1));
    store.rows.set(INES_MEMBER, stored(INES_MEMBER, INES, 'admin', 3));
  });

  it('makes the new owner owner and the previous owner admin, each at its version', async () => {
    await apply.execute(transfer(4, 2));

    expect(store.rows.get(INES_MEMBER)).toMatchObject({ role: 'owner', version: 4 });
    expect(store.rows.get(CAMILLE_MEMBER)).toMatchObject({ role: 'admin', version: 2 });
  });

  it('changes nothing when the same transfer is applied again', async () => {
    await apply.execute(transfer(4, 2));
    const writes: number = store.writes;

    await apply.execute(transfer(4, 2));

    expect(store.writes).toBe(writes);
    expect(store.rows.get(INES_MEMBER)).toMatchObject({ role: 'owner', version: 4 });
    expect(store.rows.get(CAMILLE_MEMBER)).toMatchObject({ role: 'admin', version: 2 });
  });

  it('skips a change older than the copy, and a later role change still applies over it', async () => {
    const roles: ApplyMembershipChange = new ApplyMembershipChange(
      store,
      new InMemoryDeletedOrganizations(store),
    );
    // Camille was made a member at version 3 before the transfer of version 2 arrived.
    await roles.execute({
      kind: 'role-changed',
      memberId: CAMILLE_MEMBER,
      organizationId: ATELIER_NORD,
      userId: CAMILLE,
      role: 'member',
      version: 3,
      occurredAt: new Date('2026-11-09T11:00:00Z'),
    });

    await apply.execute(transfer(4, 2));

    expect(store.rows.get(CAMILLE_MEMBER)).toMatchObject({ role: 'member', version: 3 });
    expect(store.rows.get(INES_MEMBER)).toMatchObject({ role: 'owner', version: 4 });
  });

  it('keeps a removed membership removed', async () => {
    store.rows.set(CAMILLE_MEMBER, {
      ...stored(CAMILLE_MEMBER, CAMILLE, 'owner', 3),
      removedAt: new Date('2026-11-09T11:00:00Z'),
    });

    await apply.execute(transfer(4, 2));

    expect(store.rows.get(CAMILLE_MEMBER)).toMatchObject({ role: 'owner', version: 3 });
    expect(store.rows.get(CAMILLE_MEMBER)?.removedAt).not.toBeNull();
  });

  it('creates a membership the copy has not seen yet, with the role of the transfer', async () => {
    store.rows.delete(INES_MEMBER);

    await apply.execute(transfer(2, 2));

    expect(store.rows.get(INES_MEMBER)).toEqual(stored(INES_MEMBER, INES, 'owner', 2));
  });

  it('rolls the first change back when the second one is refused', async () => {
    // The rows are applied in the order of their ids: Camille's first, then Inès's, which is
    // stored under another account and refused after Camille's update was written.
    store.rows.set(INES_MEMBER, stored(INES_MEMBER, CAMILLE, 'admin', 3));
    const writes: number = store.writes;

    await expect(apply.execute(transfer(4, 2))).rejects.toThrow(MembershipMismatchError);

    expect(store.writes).toBe(writes);
    expect(store.rows.get(CAMILLE_MEMBER)).toEqual(stored(CAMILLE_MEMBER, CAMILLE, 'owner', 1));
    expect(store.rows.get(INES_MEMBER)).toEqual(stored(INES_MEMBER, CAMILLE, 'admin', 3));
  });
});
