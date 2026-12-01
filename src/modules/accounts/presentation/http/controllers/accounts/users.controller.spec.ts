import {
  GetUserResponse,
  UpdateUserResponse,
} from '@cadenway/contracts/validators/internal/identity-service';
import { runWithOrganizationContext } from '@cadenway/nest-common';
import type { OrganizationContext } from '@cadenway/nest-common';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import type { AccountView } from '../../../../application/projections/accounts/account-view.projection.js';
import type { UpdateUserProfile } from '../../../../application/use-cases/commands/accounts/update-user-profile/update-user-profile.use-case.js';
import type { GetUser } from '../../../../application/use-cases/queries/accounts/get-user/get-user.use-case.js';
import type { UpdateUserBody } from '../../dto/input/accounts/update-user-body.dto.js';
import { UsersController } from './users.controller.js';

/** Camille Martin (CM), of Atelier Nord. */
const camilleId = '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30';

/** The verified internal token of Camille's session, without an organization. */
const camille: OrganizationContext = {
  organizationId: null,
  actor: { type: 'user', id: camilleId },
  role: null,
  scopes: [],
};

/** Camille's account after she chose a first day of the week. */
const VIEW: AccountView = {
  id: camilleId,
  name: 'Camille Martin',
  email: 'camille.martin@ateliernord.fr',
  language: 'fr',
  displayName: null,
  jobTitle: null,
  timeZone: 'Europe/Paris',
  dateFormat: 'numeric',
  weekStart: 'sunday',
  listDensity: 'standard',
  reducedMotion: false,
  singleKeyShortcuts: true,
  version: 3,
  passwordChangedAt: new Date('2026-08-12T09:30:00Z'),
};

/** A response the refusals never touch here. */
const response = {} as Response;

describe('UsersController', () => {
  it('passes each preference of the patch to the use case, and only those given', async () => {
    const execute = vi.fn().mockResolvedValue(VIEW);
    const controller = new UsersController(
      { execute: vi.fn() } as unknown as GetUser,
      { execute } as unknown as UpdateUserProfile,
    );
    const body = {
      weekStart: 'sunday',
      reducedMotion: false,
      singleKeyShortcuts: true,
    } as UpdateUserBody;

    const user = await runWithOrganizationContext(camille, () =>
      controller.update({ userId: camilleId }, body, '"2"', response),
    );

    expect(execute).toHaveBeenCalledExactlyOnceWith({
      actorUserId: camilleId,
      userId: camilleId,
      expectedVersions: [2],
      patch: { weekStart: 'sunday', reducedMotion: false, singleKeyShortcuts: true },
    });
    expect(UpdateUserResponse.parse(user)).toEqual(user);
    expect(user).toMatchObject({
      dateFormat: 'numeric',
      weekStart: 'sunday',
      listDensity: 'standard',
      reducedMotion: false,
      singleKeyShortcuts: true,
      version: 3,
    });
  });

  it('answers the read with the five preferences', async () => {
    const controller = new UsersController(
      { execute: vi.fn().mockResolvedValue(VIEW) } as unknown as GetUser,
      { execute: vi.fn() } as unknown as UpdateUserProfile,
    );

    const user = await runWithOrganizationContext(camille, () =>
      controller.read({ userId: camilleId }, response),
    );

    expect(GetUserResponse.parse(user)).toEqual(user);
    expect(Object.keys(user)).toEqual(
      expect.arrayContaining([
        'dateFormat',
        'weekStart',
        'listDensity',
        'reducedMotion',
        'singleKeyShortcuts',
      ]),
    );
  });
});
