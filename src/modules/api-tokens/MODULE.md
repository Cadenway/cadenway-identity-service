# API tokens

## Purpose

The personal API tokens of the account screen "Jetons d'API" (P2b plan, decision 6): a signed-in
person creates a token for the current organization of the session, lists the active ones and
revokes one; the API gateway introspects the bearer token of every request that carries one. A
token acts with the rights of its user in its organization, within its scopes.

It does not own the scopes a route requires nor the rate limit (the gateway), nor the memberships
(the memberships module, read through `FindActiveMembership`).

## Public entry points

| Entry point                                      | Consumers                        |
| ------------------------------------------------ | -------------------------------- |
| `api-tokens.module`                              | accounts, organization-deletions |
| `public/api-token/revoke-user-api-tokens`        | accounts                         |
| `public/api-token/erase-user-api-tokens`         | accounts                         |
| `public/api-token/erase-organization-api-tokens` | organization-deletions           |

`ApiTokensModule` exports the `RevokeUserApiTokens` and `EraseUserApiTokens` providers, with their
input and output types: the accounts module binds them to its `AccountApiTokens` port for the
deletion of an account, and they join its system transaction. It also exports
`EraseOrganizationApiTokens`, which the organization-deletions module calls in the tenant
transaction of an organization deleted for good. `ApiTokensModule` imports
`MembershipsModule` and binds its own `ActiveMemberships` port to the `FindActiveMembership`
provider that module exports, and `SessionsModule`, binding its `RecentAuthentications` port to
`CheckOrganizationSessionAuthentication` and its `OrganizationAccess` port to
`CheckOrganizationAccess` (`sessions/public/authentication-policy/check-organization-access`, P2c-2),
which joins the system transaction of the introspection.

Its `ReauthenticationMethods` port is bound to `accounts/public/authentication/find-reauthentication-methods`.
The accounts module imports this one, so `ApiTokensModule` cannot import it back: the binding looks
the exported `FindReauthenticationMethods` provider up through `ModuleRef` (`strict: false`) when a
refusal needs it. It reads in a read-only system transaction of its own, after the tenant
transaction of the creation has rolled back.

## Owned tables

| Table        | Key                       | Organization scoping                                     |
| ------------ | ------------------------- | -------------------------------------------------------- |
| `api_tokens` | `id`, unique `token_hash` | `organization_id`, policy of the kit, enabled and forced |

Created by `migrations/0003_organization_context_and_api_tokens.sql`, which forces the policy by
hand. `user_id` names an account of the accounts module without a foreign key. Index
`(organization_id, user_id, created_at, id)` for the list, and `(user_id)` for the revocation and
the erasure of the tokens of a person in every organization (migration 0004); `scopes` is a
`text[]` with a `CHECK` on the four known scopes, widened by a migration when the contract adds
one. `api_token_generation` (migration 0014, default `0`, so the tokens created before it hold
`0`) is the `apiTokenGeneration` of the membership proof that authorized the creation.

## API

From `openapi/internal/identity-service.yaml` of the installed `@cadenway/contracts`; issuer
`api-gateway` only.

| Route                                         | Actor    | Organization | Success                     | Refusals                                                                                                                         |
| --------------------------------------------- | -------- | ------------ | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `POST /internal/v1/api-tokens`                | `user`   | Required     | 201, `Location`, secret     | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, 404 `organization.not-found`, 503 `organization.unavailable` |
| `GET /internal/v1/api-tokens`                 | `user`   | Required     | 200, one page               | 400                                                                                                                              |
| `DELETE /internal/v1/api-tokens/{apiTokenId}` | `user`   | Required     | 204                         | 400, 404 `api-token.not-found`                                                                                                   |
| `POST /internal/v1/api-tokens/introspect`     | `system` | None         | 200, `active` true or false | 400, 503 if the configured membership authority is unavailable                                                                   |

Every route also answers the 401 and 403 of the internal token guard, `403
auth.organization-required` included for the routes of a session. The gateway answers `403
organization.not-selected` before the call when the session has no current organization, and
refuses a personal token on these routes (`403 auth.api-token-not-accepted`): only a session
manages tokens.

## Events emitted

None: the contract declares no token event.

## Events consumed

None directly. A removal reaches the tokens through the copy of the memberships: the introspection
answers `active: false` for a token whose user is no longer a member of its organization.

## Invariants

- The secret is `cw_pat_`, 30 base62 characters from `randomInt` of `node:crypto`, then 6 base62
  characters of the CRC32 of those 30 (`cw-identity-security`). It is returned once, by the
  creation; only its SHA-256 and its first 11 characters are stored; it is never logged, never in
  an event, never in a list.
- A token belongs to its user and to the organization of the internal token of its creation, the
  current organization of the session.
- The creation requires a recent authentication of the session of the request, `sessionId` of the
  body (decision 4 of P2c): without `sessionId`, or when its person did not prove who they are in
  the last 10 minutes, `auth.reauthentication-required` with `details.methods`, and nothing is
  created. The methods are those the re-authentication route accepts for the account, which the
  accounts module chooses (`[password]`, `[authenticator-app]`, `[email-code]`,
  `[email-code-and-authenticator-app]`, `[sso]` or `[sso-and-authenticator-app]`); with two-step
  verification, only a second factor counts
  (P2c-2). A session that is not an open session of the actor acting on that organization answers
  `session.not-found`.
- The creation also requires a current membership proof of organization-service for the actor in
  the organization, read before the transaction; the token stores its `apiTokenGeneration`. A
  proof that confirms no membership answers `404 organization.not-found` and creates nothing; an
  unavailable proof answers `503 organization.unavailable`.
- A token whose stored generation is lower than the `apiTokenGeneration` of the current proof is
  inactive for good: a cancellation of the deletion of its organization committed after its
  creation was authorized, even one in flight at the scheduling ("Personal API tokens of an
  organization whose deletion was cancelled", `openapi/internal/identity-service.yaml`). The copy
  of the memberships knows no generation: a rollout without the authority does not fence.
- The final deletion of an organization erases its tokens (`EraseOrganizationApiTokens`, by
  batches through the index the organization leads); the scheduling revokes none.
- The scheduling of the deletion of an account revokes every token of the person, in every
  organization, with the next version of each; the deletion erases them.
- Name trimmed, 1 to 100 characters; 1 to 4 scopes among `tasks:read`, `tasks:write`,
  `members:read`, `webhooks:manage`, a scope given twice counting once; expiry 30 days (default),
  90 days, 1 year (the same date of the next year, UTC) or never.
- A token is active when it is known by its hash, neither revoked nor expired, and its user has an
  active membership in its organization. When configured, Organization proves the current role or
  membership removal independently of the copy. A live but unavailable proof returns
  `503 organization.unavailable`. After rejoining the organization, a still-valid token can act
  with the role of the new membership. A malformed value, one whose check characters do not match,
  and a session token are inactive without a lookup.
- An active token of a member whom the authentication policy of its organization requires to have
  two-step verification, and who has none, introspects with `withheldOrganization`
  (`organization.mfa-required`) and no scope, its organization and role kept (decision 8 of P2c); it
  stays active, and the person turning two-step verification on ends the withholding at the next
  introspection.
- The list holds the tokens of the caller in the organization of the internal token that are
  neither revoked nor expired, the most recently created first.
- Revoking a revoked token answers 204 and changes nothing; a token of another user or
  organization answers like an unknown id.
- `lastUsedAt` is written by an active introspection at most once a minute, without a lock: a
  concurrent later write wins.

## Transactions

- Creation, list and revocation run in the tenant transaction of the organization of the internal
  token (`TenantApiTokensUnitOfWork`): the runner sets it, the policy of `api_tokens` keeps the
  work inside it, and every query names it again. The revocation locks the token. The check of the
  recent authentication of the creation joins that tenant transaction and locks the session, so a
  scheduling of the deletion of the account that overlaps the creation revokes the new token too.
- `RevokeUserApiTokens` and `EraseUserApiTokens` run in `SystemApiTokensUnitOfWork` and join the
  system transaction of the accounts use case that calls them (the scheduling and the completion of
  a deletion); the tokens are locked before their revocation.
- The configured introspection finds the token by its hash, checks Organization outside the system
  transaction and rechecks the token before applying the local authentication policy and writing
  the last use. During rollout without the current authority configured, reading the token and
  its membership from the projection, applying the policy and writing the last use run in one
  system transaction.

## Decisions

- **Rollback.** This release is the minimum rollback target of identity-service once
  organization-service turns `ORGANIZATION_DELETION_ENABLED` on: the generation fence lives here. A
  previous release neither stores `apiTokenGeneration` at creation nor compares it at
  introspection, so a token created before the cancellation of a deletion would act again. Roll
  back freely before that flag is ever on; after it, keep this release as the floor.

- The system runner serves the introspection, a bounded exception like the one of the sessions
  module: the gateway calls it as itself without an organization, and the organization of a token
  is known once it is found. The exception is bounded to reading one token by its hash and writing
  its last use; every other route uses the tenant runner. The revocation and the erasure of the
  tokens of a person for the deletion of the account are the other bounded exception: they serve
  no route with an organization, name their rows by `user_id`, and join the system transaction of
  the accounts module.
- The contract lists no `503` and no proof refusal for `POST /internal/v1/api-tokens`; the
  creation answers the refusals of every proof-dependent route of this service: a confirmed absence
  is `404 organization.not-found` (`OrganizationNotFound` of the same document; "A scheduled
  organization leaves every context"), not `404 session.not-found`, which the gateway would answer
  as a session expiry, and an unavailable proof `503 organization.unavailable`. An open point for
  cadenway-api-contracts, which should list both.
- The internal creation body carries `sessionId` as optional (`@cadenway/contracts` 0.7.0); the
  gateway always sends it, and its absence answers `403 auth.reauthentication-required`, as the
  contract states.
- The secret is drawn with `randomInt` character by character, which has no modulo bias, and its
  CRC32 is computed by `crc32` of `node:zlib` over the 30 random characters, encoded in base62 with
  leading zeros. A CRC32 is not a security measure: it lets a malformed or truncated token be
  refused without a query, and a secret scanner recognize one.
- A token is bound to its organization, not to the membership of its creation: a person removed
  then invited again finds the tokens that are neither revoked nor expired working again, as the
  contract states ("A token of a removed member is inactive while the person is not a member, and
  active again, until revoked or expired, once they join the organization again with a new
  membership"). The sessions behave differently (see the sessions module).
- The query parameter `limit` is checked by the generated `ListApiTokensInternalQueryParams`
  alone, which reads it from its text with `Number()` (`@cadenway/contracts` 0.6.0): a value that
  is not then a whole number from 1 to 100 answers `400 request.invalid`.
- A cursor that is not one of this list answers `400 request.invalid` with one issue on `cursor`
  (`invalid_cursor`), the code the contract declares: `decodeCursor` of `@cadenway/nest-common`
  raises it for a malformed cursor or one issued for another sort, and the mapper raises the same
  for a decoded position this list never writes: an instant not in the form `toISOString` gives,
  or of a year outside 1970 to 9999, which PostgreSQL would refuse with a 500, or an id that is not
  a UUID. The cursor is not signed; it only moves the page within the caller's own tokens.
- `tests/organization-context.int-spec.ts` proves the lifecycle on real PostgreSQL and NATS:
  creation, introspection with scopes and organization, `lastUsedAt` written once a minute,
  revocation, expiry, and a removal of the membership.
