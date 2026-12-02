import {
  ListDeletedOrganizationsInternalQueryParams,
  ListDeletedOrganizationsInternalResponse,
} from '@cadenway/contracts/validators/internal/organization-service';
import type { InternalTokenSigner } from '@cadenway/nest-common';
import { assertNoActiveTransaction } from '@cadenway/nest-common/database';
import { z } from 'zod';

import type { DeletedOrganizationPage } from '../../../application/models/organization-deletion/deleted-organization-page.model.js';
import type { DeletedOrganizations } from '../../../application/ports/outbound/organization/organization-deletion/deleted-organizations.port.js';

const exportPath = '/internal/v1/deleted-organizations';
const timeoutMs = 5_000;
const responseLimitBytes = 256 * 1024;

/** The refusal of a request, its cursor included, by organization-service. */
const invalidRequest = z.object({ status: z.literal(400), code: z.literal('request.invalid') });

/** Reads a JSON body no larger than the limit. */
async function readJson(response: Response): Promise<unknown> {
  if (response.body === null) throw new Error('Missing export response body.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > responseLimitBytes) throw new Error('Export response body too large.');
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode()) as unknown;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/**
 * `DeletedOrganizations` on `GET /internal/v1/deleted-organizations` of organization-service
 * (`listDeletedOrganizationsInternal`), at the operator-supplied origin, signed as the system
 * actor `identity-service` without organization, role or scopes, as the operation requires. Only a
 * `200` whose body matches the contract is a page. A `400 request.invalid` of a read with a cursor
 * answers `cursor-rejected`, so the recovery starts again from the first page; anything
 * else fails with a fixed error, so the job retries without storing upstream data.
 */
export class OrganizationDeletedOrganizations implements DeletedOrganizations {
  // #region Constructor
  /** Binds the trusted origin and the signer of this service. */
  public constructor(
    private readonly origin: string,
    private readonly signer: Pick<InternalTokenSigner, 'sign'>,
    private readonly fetcher: typeof fetch = globalThis.fetch,
  ) {}
  // #endregion

  // #region Methods
  /** Reads one page of the export. */
  public async page(
    cursor: string | null,
    limit: number,
  ): Promise<DeletedOrganizationPage | 'cursor-rejected'> {
    assertNoActiveTransaction();
    const query = ListDeletedOrganizationsInternalQueryParams.parse(
      cursor === null ? { limit } : { cursor, limit },
    );
    const endpoint = new URL(exportPath, this.origin);
    if (query.cursor !== undefined) endpoint.searchParams.set('cursor', query.cursor);
    endpoint.searchParams.set('limit', String(query.limit));
    let rejected: boolean = false;
    try {
      const token = await this.signer.sign('organization-service', {
        actor: { type: 'system', id: 'identity-service' },
        organizationId: null,
        scopes: [],
      });
      const response = await this.fetcher(endpoint, {
        method: 'GET',
        headers: { accept: 'application/json', authorization: `Bearer ${token}` },
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const mediaType = response.headers
        .get('content-type')
        ?.split(';', 1)[0]
        ?.trim()
        .toLowerCase();
      if (response.status === 200 && mediaType === 'application/json') {
        const page = ListDeletedOrganizationsInternalResponse.parse(await readJson(response));
        return {
          items: page.items.map((item) => ({
            organizationId: item.organizationId,
            deletedAt: new Date(item.deletedAt),
          })),
          nextCursor: page.nextCursor,
        };
      }
      if (
        response.status === 400 &&
        mediaType === 'application/problem+json' &&
        query.cursor !== undefined &&
        invalidRequest.safeParse(await readJson(response)).success
      ) {
        rejected = true;
      }
      void response.body?.cancel().catch(() => undefined);
    } catch {
      // Transport, JWT and schema errors may quote upstream data: keep the error fixed.
    }
    if (rejected) {
      return 'cursor-rejected';
    }
    throw new Error('The export of deleted organizations is unavailable.');
  }
  // #endregion
}
