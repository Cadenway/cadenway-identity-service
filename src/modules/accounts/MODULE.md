# Accounts

## Purpose

Who the person is and how they prove it, before and after a session exists:

- users: name, address, language, the verified flag, the version of the account and its count of
  accepted sign-ups, the profile of the mockup's "Profil" (display name, job title, time zone), the
  five preferences of Compte › Préférences (date format, first day of the week, list density,
  reduced motion, single-key shortcuts; the theme stays on each device), when the password was
  last set, and a scheduled deletion;
- password credentials: the argon2id hash of each password, with the pepper;
- one-time codes: the 6-digit codes of the email verification, of the sign-in by email and of the
  change of address, stored as keyed hashes, with their expiry and their wrong attempts;
- password reset links ("Mot de passe oublié"), stored as the SHA-256 of their token;
- the pending change of address of each account, bound to the session that asked for it;
- the throttles of the code requests and of the reset requests, and the lockout of the password
  sign-in, per address;
- the seven authentication flows, the reading of an account and the update of its profile;
- the security of the account (P2c-1): the change and the reset of the password, the confirmation of
  the password in a session (re-authentication), the change of address, and the scheduling, the
  cancellation (by a sign-in) and the completion (by a durable job) of the deletion of the account;
- the two-step verification of the account (P2c-2, decisions 7 and 8 of P2c; Mfa and Compte ›
  Sécurité of the mockup): the authenticator app (TOTP, RFC 6238), its secret sealed at rest; the
  10 backup codes, stored as keyed hashes; up to 10 security keys (WebAuthn); the two-step challenge
  of the sign-ins, answered with the app, a backup code or a key; the re-authentication with a code
  of the app; and the disabling, refused while the policy of an organization requires it;
- the personal status message of the account (Compte › Profil, "Message de statut"): a pictogram, a
  one-line text, the "Effacer après" choice and the `clearsAt` computed from it, with its own
  version, read, saved and cleared by its owner, and read in bulk for the members the gateway
  lists;
- the desktop sign-in handoff (`@cadenway/contracts` 0.73.0, "Desktop sign-in handoff"): the
  approval of a browser session by a proof, or at the identity provider of the company SSO, the
  issue of a code of 120 seconds and its redemption for a persistent session of the desktop window,
  on while `IDENTITY_DESKTOP_HANDOFF_EPOCH` is set.

It does not own sessions: a successful sign-in opens one through the sessions module, which owns
them, their introspection, their list, their revocation and their recent authentication, the
trusted devices, the fact that an account has two-step verification, and the authentication
policies of the organizations; nor the personal API tokens (the api-tokens module) nor the
memberships (the memberships module).

## Public entry points

| Entry point                                             | Consumers              |
| ------------------------------------------------------- | ---------------------- |
| `accounts.module`                                       | organization-deletions |
| `public/federated-sign-in/erase-organization-saml-data` | organization-deletions |
| `public/authentication/find-reauthentication-methods`   | api-tokens, sessions   |

`AccountsModule` exports `EraseOrganizationSamlData`: at the final deletion of an organization, it
deletes a batch of the SAML links and assertion replay markers of that organization in the tenant
transaction of the organization context of its caller, the organization-deletions module. It also
exports `FindReauthenticationMethods`: the methods of `auth.reauthentication-required` for an account,
exactly those `POST /internal/v1/sessions/{sessionId}/reauthentication` accepts for it, read in a
read-only system transaction of its own. The api-tokens and sessions modules, which this one imports,
look it up through `ModuleRef` for the refusals of their guarded routes (the creation of a personal API
token, the change of the authentication policy).

`accounts.module.ts` registers the HTTP controllers, the job handlers and the module's providers. It
imports `SessionsModule`, `ApiTokensModule` and `MembershipsModule`, and binds its own ports to the
providers they export, in `composition/providers/adapters/accounts/`:

- `SessionOpener` to `sessions/public/session/open-session`;
- `AccountSessions` to `check-session-authentication`, `authenticate-session`,
  `end-recent-authentication`, `revoke-user-sessions`, `count-open-sessions`,
  `erase-user-sessions`, `lock-revocation-generation`, `advance-revocation-generation` and
  `describe-open-session` of `sessions/public/session/`;
- `ReadRecentSessionAuthentication` to `sessions/public/session/get-recent-authentication`;
- `AccountApiTokens` to `revoke-user-api-tokens` and `erase-user-api-tokens` of
  `api-tokens/public/api-token/`;
- `OwnedOrganizations` to `memberships/public/membership/find-owned-organizations`;
- the standing of an account of the company SSO only (`AccountsStore.companySso`) to
  `memberships/public/membership/find-active-membership`, an unlocked read of the local copy;
- in `composition/providers/adapters/two-step/`, `TrustedDevices` to `trust-device`,
  `check-trusted-device` and `forget-trusted-devices` of `sessions/public/trusted-device/`,
  `TwoStepEnrollments` to `sessions/public/session/record-two-step-verification`, and
  `TwoStepRequirements` to `sessions/public/authentication-policy/find-two-step-requirements`.

Each of them runs in the system runner of the kit and joins the system transaction of the accounts
use case that calls it.

## Owned tables

| Table                        | Key                                                   | Organization scoping                             |
| ---------------------------- | ----------------------------------------------------- | ------------------------------------------------ |
| `users`                      | `id`, unique `email`                                  | None: an account belongs to a person, no policy  |
| `avatar_uploads`             | `id`, unique owner and idempotency digest             | None: follows its account, no policy             |
| `password_credentials`       | `user_id` (cascade)                                   | None: follows its account, no policy             |
| `one_time_codes`             | `id`; one current per user and purpose                | None: follows its account, no policy             |
| `password_reset_links`       | `id`, unique `token_hash`; one current                | None: follows its account (cascade), no policy   |
| `email_changes`              | `user_id` (cascade)                                   | None: follows its account, no policy             |
| `code_requests`              | `email`                                               | None: per address, account or not, no policy     |
| `password_reset_requests`    | `email`                                               | None: per address, account or not, no policy     |
| `sign_in_attempts`           | `email`                                               | None: per address, account or not, no policy     |
| `two_step_verifications`     | `user_id` (cascade), unique `webauthn_user_handle`    | None: follows its account, no policy             |
| `backup_codes`               | `id`, unique (`user_id`, `code_hash`) (cascade)       | None: follows its account, no policy             |
| `security_keys`              | `id`, unique `credential_id` (cascade)                | None: follows its account, no policy             |
| `authenticator_app_setups`   | `user_id` (cascade)                                   | None: follows its account, no policy             |
| `security_key_registrations` | `user_id` (cascade)                                   | None: follows its account, no policy             |
| `sign_in_challenges`         | `id`, unique `user_id`, unique `token_hash` (cascade) | None: follows its account, no policy             |
| `federated_account_links`    | active identity digest, one active link per provider  | None: follows its account, no policy             |
| `federated_sign_in_flows`    | `id`, unique state and optional receipt digest        | None: follows a browser-bound sign-in, no policy |
| `saml_account_links`         | unique organization, connection and identity digest   | Forced organization policy, account cascade      |
| `desktop_handoff_approvals`  | `id`; one unused per session                          | None: follows its account (cascade), no policy   |
| `desktop_handoff_codes`      | `code_hash`                                           | None: follows its account (cascade), no policy   |
| `desktop_handoff_sso_flows`  | `id`, unique state and optional receipt digest        | None: follows its account (cascade), no policy   |

Created by `migrations/0001_accounts_and_sessions.sql`; `users.sign_up_count` by
`migrations/0002_sign_up_count.sql`, which backfills it from the version; `users.display_name`,
`users.job_title` and `users.time_zone` (default `Europe/Paris`) by
`migrations/0003_organization_context_and_api_tokens.sql`, the values of an account that never set
them; `users.password_changed_at` (backfilled from the credential), `users.delete_at`,
`users.deletion_checked_at` (with a partial index on `delete_at`), `password_reset_links`,
`password_reset_requests` and `email_changes` by `migrations/0004_account_security.sql`.
`users.status_message_icon`, `users.status_message_text`, `users.status_message_clear_after`,
`users.status_message_clears_at` (all nullable) and `users.status_message_version` (default 0) come
from `migrations/0012_status_message.sql`, expand only and without a backfill: its four checks (the
pictogram, the text and the choice together, the choice among the five of
`StatusMessageClearAfter`, `clears_at` set exactly when the choice is not `never`, a nonnegative
version) are added `NOT VALID`, like those of 0010, so the migration takes the lock of `users`
briefly without scanning it; every existing row holds them, and new and updated rows are checked. A
choice added to the contract later needs a migration that replaces the check. Rolling back to the
previous image leaves the columns unread and unwritten.
`users.date_format` (default `numeric`), `users.week_start` (`monday`), `users.list_density`
(`standard`), `users.reduced_motion` (`false`) and `users.single_key_shortcuts` (`true`), all
`not null`, come from `migrations/0013_account_preferences.sql`, expand only and without a
backfill: a constant default is a metadata-only change, so every existing account reads the
defaults of the contract, and the three checks that close the enumerations to the choices of
`@cadenway/contracts` 0.50.0 are added `NOT VALID`, like those of 0012. Rolling back to the
previous image leaves the columns unread and unwritten (its inserts take the defaults). The
migration keeps every account `version`, though the `User` it tags gains five members: the only
caller of `GET /internal/v1/users/{userId}`, the API gateway, sends it no `If-None-Match` or
`If-Modified-Since` (its `getUser` adds no header and accepts only a `200`, and its
`unconditionalRead` drops both from every public read), so no ETag taken before the migration can
turn into a `304` that hides them. A choice
added to the contract later needs a migration that replaces its check, and a release that reads
the new value before one writes it, since this release refuses to restore an account holding it.
The six tables of two-step verification come from `migrations/0005_two_step_verification.sql`, which
only creates them (expand only): `two_step_verifications` holds the sealed secret of the app
(`authenticator_secret`), when it was configured, the last accepted time step, the WebAuthn handle of
the account, the count of wrong answers (0 to 5, checked) and the end of a lockout, when the backup
codes were generated and when two-step verification was turned on; `backup_codes` the HMAC of each
code and when it was used; `security_keys` the credential id, the public key (COSE, base64url), the
signature counter, the transports, the backup flags and the last use of each key, read by account
through the index on `user_id`; `authenticator_app_setups` and `security_key_registrations` the one
pending setup and registration of an account, with their session and expiry; `sign_in_challenges`
the one open challenge of an account (the SHA-256 of its token, its `rememberMe`, its expiry and the
WebAuthn challenge of its latest options). `email_changes.session_id`,
`authenticator_app_setups.session_id` and `security_key_registrations.session_id` name a session of
the sessions module without a foreign key. Row-level
security applies to the tables with an `organization_id` (`cw-database-conventions`); none of these
has one, since the contracts give an account, its codes, its links and its lockout no organization
(`organizationId` is always `null` in `asyncapi/identity-service.yaml`). So they carry no policy and
nothing to force: the barrier is that every query names its account by id, or its address, or its
code by account and purpose, or its link by the hash of its token, and that a user reaches only the
account of its verified internal token. The application role `identity_app` reads and writes their
rows and runs no DDL on them.

Migration 0009 creates the two global federated sign-in tables. The link
pins a verified provider identity to a local account. The flow stores state, browser and callback
receipt digests, a version and an indexed retention deadline. The repositories require a system
transaction and lock the flow before advancing its version or redeeming a receipt. A failed
transaction leaves the receipt available for its legitimate browser to retry.

The same migration adds isolated SAML links. Identity uses the
organization and connection of the claimed flow for each link lookup and recheck in its existing
system transaction. The same issuer and subject can identify different accounts in separate
connections. The new table has a forced organization policy and leaves the global social
identities and their digests unchanged. The application rejects unscoped SAML links and receipts
from the earlier schema, whose trusted connection cannot be recovered. A replacement trust
connection gets a new ID even if it uses the same issuer. Rollback retains the table. Disable
SAML before reverting to an image without scoped links.

The SAML replay table records accepted assertion digests until the end of
their validity window. It uses forced RLS and scopes each assertion to the configured organization
and connection. A provisioned SAML connection is selected by its verified work domain and then
bound to the browser flow. The callback checks the original request, the pinned signing authority
and the current account link and membership before issuing a receipt.

Migration 0009 adds the optional connection and link reference to pending MFA challenges and
indexes assertion expiry for global cleanup. Every second-factor response rechecks the exact link
and current authority before issuing a session.

The social provider port exchanges codes after the original provider, state and browser binding
have been claimed. Google, Microsoft and GitLab use fixed HTTPS authority endpoints and verify the
ID token signature, issuer, audience, expiration, nonce and subject. Microsoft configuration uses a
concrete issuer with its corresponding signing keys. GitHub uses an authenticated request to its
fixed user endpoint. Both adapters use S256 and the exact configured callback, and return only the
provider identity required to look up an existing link and its display label: the GitHub `login`
(scope `read:user`), the `email` claim of Google and Microsoft (scope `openid email`) and the
`preferred_username` claim of GitLab (scope `openid profile`). An explicit GitHub sign-up also
requests `user:email` and requires the authenticated account's verified primary email. The callback orchestration owns claiming
state and calls the provider outside the database transaction. The API gateway waits 2 seconds at
most for the callback and forwards what is left in `X-Request-Timeout-Ms`; the provider gets that
time less 500 ms, kept to commit the receipt and answer, then its requests are aborted and it
counts as unavailable (a failure recorded on a link receipt, `503 auth.federated-unavailable` for a
sign-in), so a link flow whose state was claimed still gets its receipt of intent `link`. Each
flow transaction (`SystemSocialFlowUnitOfWork`) is bounded by the time left and fails only once
nothing of it can commit (`503 auth.federated-unavailable`): a connection that arrives after the
deadline is released without running the stage; in the transaction the lock and statement
timeouts are lowered to the time left, and the deadline is checked again just before the commit,
so a stage whose last statement ends past it rolls back. Known limit: a claimed flow whose receipt
could not be written in time stays claimed and must be started again; a replayed callback answers
`422`, as before.

Migration 0016 (`@cadenway/contracts` 0.60.0, sign-in providers) adds `account_label` (the display
label of the provider account) and `last_used_at` to `federated_account_links`, and
`account_label` and `account_label_captured` (default `false`) to `federated_sign_in_flows`,
expand only, their checks added `NOT VALID`. The
unique index on every identity digest stays: an identity keeps one row, which linking it again
after its removal reactivates for the same or another account, with a new link id (so a challenge
or receipt bound to the removed link never applies to the new one) and a new `created_at`. A lookup
by digest therefore finds one row through that index, the unordered `LIMIT 1` of the previous
release included. `src/migrate.ts` builds `federated_account_links_active_provider_unique` (one
active link per account and provider) with `CREATE INDEX CONCURRENTLY` once the migrations
committed; a build stops on a duplicate active provider of an account, which no released version
could write.

The label a social sign-in callback captures is stored in `federated_sign_in_flows.account_label`,
never in `state`: the previous release rebuilds the state from the members it knows and its save
compares the rebuilt state with the stored one, so any other member would make its finish refuse a
receipt issued by this release. A sign-in state keeps exactly that shape (the aggregate spec replays
the previous copy). A flow of intent `link` carries its binding and outcome in `state`; the
previous release refuses it at the claim (the binding makes the state differ) and has no link
finish route. Rolling back to the previous image leaves the new columns unread and unwritten; that
image never inserts a link.

Migration 0017 adds `client_id` to `federated_account_links` and to `federated_sign_in_flows`,
expand only, their checks added `NOT VALID`. A link callback records on its flow, beside the state
(as `account_label`, since the previous release compares the state whole), the application (OAuth
client id) that verified the identity; the link finish refuses a Microsoft receipt that names none
or another than the configured one (`auth.provider-link-failed`, the receipt consumed), and each
link made since records the application of its receipt, a reactivated row included (a receipt of
the previous release, for another provider, the configured one). Microsoft issues a different
`sub` to each application of a tenant, so
a Microsoft link counts (`enabled`, a remaining method, the callback) only while that application
is the configured one; Google, GitHub and GitLab give one subject per account and are not compared.
Earlier rows keep `null` and are not backfilled: production configures GitHub only, and a
Microsoft link without an application counts as not configured (removable, never a remaining
method, refused at the callback) until it is linked again. Rolling back leaves the columns unread;
the previous image writes `null` on a new link, which then counts as not configured for Microsoft,
and a Microsoft receipt it issued is refused by this release's finish.

`SOCIAL_SIGN_IN_CONFIG` enables the providers. A social sign-in only reaches an account linked in
`federated_account_links`. An existing account adds a link through the link finish when signed in by
another method (`POST .../sign-in-providers/linking/finish`); an unconfigured provider answers
`409 auth.provider-not-enabled` there. Rollout (Cadenway/cadenway-api-contracts#166): the gateway
that routes callback receipts by `intent` ships on every instance first, then this service, which
serves the link start from its first release without a separate switch: the link start is the only
way to create a flow of intent `link`, and a link receipt that still reached a gateway predating
linking is refused at the sign-in finish and opens no session. Rotate a state key in two rollouts: add the new key to `stateKeys` on every
replica while `activeKeyVersion` still names the old one, then make the new key active. Keep both
keys through the longest flow lifetime and any rollback window.

Migration 0019 adds nullable `signup_language` to `federated_sign_in_flows`. Only an explicit
GitHub sign-up with accepted terms sets it. Once the browser proves the state and binding and
GitHub verifies the identity, the callback provisions a fresh verified account with no password
credential and links the provider. A matching existing address or provider identity is refused.
Account creation, link creation, account events and the continuation receipt commit together.
The receipt is redeemed through the ordinary sign-in finish. The sign-up start is exposed only
after the published HTTP contracts are installed and implemented and every Identity instance
recognizes the marker. Before rolling Identity back to a version that ignores it, stop creating
sign-up flows and let the existing flow lifetime elapse.

Migration 0021 adds, under a 5-second lock timeout and without a table scan, nullable
`last_used_at` to `saml_account_links`, which the SAML sign-in finish records, and nullable
`saml_link_id` to `sessions` (sessions module), the link a SAML sign-in opened the session through.
The partial index `federated_sign_in_flows_reauthentication_session_index` on the session of the
re-authentication flows is declared in the schema and built by `src/migrate.ts` with
`CREATE INDEX CONCURRENTLY` once the migration committed. A re-authentication flow stores its binding (account, session, link and the member confirmed at
the start) in `federated_sign_in_flows.state.reauthentication`; an earlier release that receives the
callback of such a flow, or a replay of a completed one, reads an identity it never recorded and
fails with `500`. The SAML callback is shared with sign-in and answers a re-authentication receipt
with `purpose`, which a gateway that predates it would treat as a sign-in receipt (the sign-in
finish refuses it). Keep `IDENTITY_SSO_REAUTHENTICATION_ENABLED` off until every API gateway
instance that serves the callback reads `purpose`. To roll a gateway or identity-service back, turn
the setting off on every identity-service replica first; the drain starts once the last replica has it off and lasts the flow lifetime (10
minutes), the callback completion window (2 minutes) and the receipt lifetime (2 minutes): wait at
least 15 minutes, or until no re-authentication flow remains unexpired
(`federated_sign_in_flows` rows with a `reauthentication` key and `expires_at > now()`, see
`docs/development.md`).

Migration 0022 adds, under a 5-second lock timeout and without a table scan, nullable
`reauthentication_attempt_sequence` to `federated_sign_in_flows`, the `attemptSequence` of the start
of a re-authentication flow, with a check added `NOT VALID` (positive, at most 2^53 - 1, only on a
re-authentication flow). Existing rows hold null, a flow without order. An older binary neither
reads nor writes it and keeps working after a rollback; a rolled-back release ignores the order, as
before this column.

Migration 0023 creates `desktop_handoff_approvals` and `desktop_handoff_codes` (and
`session_revocation_generations` of the sessions module), empty, with their indexes, under a
5-second lock timeout; their foreign keys to `users` take a short lock without a scan. An approval
holds the session (no foreign key: a session that ended refuses its approval at the issue), the
`S256` challenge, the session revocation generation and the handoff epoch of its creation, and its
expiry, 5 minutes later; a code holds the SHA-256 of the code (256 random bits, never the code)
and the same columns, with an expiry 120 seconds after the issue. Checks bound the epoch (at least
1), the challenge (43 base64url characters) and the hash (64 lowercase hex digits). The expired
rows of an account are pruned when it stores a new one; the account erasure removes them by
cascade. An older binary neither reads nor writes these tables and keeps working after a rollback,
with the handoff off (see `docs/development.md` for the rollback of the epoch).

Migration 0024 creates `desktop_handoff_sso_flows`, empty, with its indexes, under a 5-second lock
timeout; its foreign key to `users` takes a short lock without a scan. A row is a company SSO flow
that approves one desktop handoff: the re-authentication flow of `FederatedSignInFlow` in `state`,
with the session, the state digest and, once the callback completed it, the receipt digest beside
it, the `S256` challenge and the handoff epoch of its start and its `attemptSequence`. The flows are
kept apart from `federated_sign_in_flows` so that the SAML callback of an older binary finds none
of them, and a start replaces and orders the desktop approval flows of its session only. Checks
bound the digests (64 lowercase hex digits), the challenge, the epoch, the `attemptSequence` and
the version. A start prunes the expired flows of the account and the expiry sweep of the federation flows
(`PurgeExpiredFederation`) the others; the account erasure removes them by cascade. An older binary neither reads nor writes the table and keeps working after a rollback.

The deletion, avatar expiry, federation expiry and authentication counter queues live in the
`pgboss` schema of `@cadenway/nest-jobs`, provisioned by `src/migrate.ts`. The avatar, federation
and authentication counter sweeps have no payload.
Every UTC minute, the federation sweep handles up to four transactions of at most 250 expired
flows and 250 eligible assertion markers each, skipping rows locked by other transactions. The
desktop approval flows share the 250 flows of a transaction: they take what the federated flows
left.

The `account.authentication-counter-sweep` removes counters that have been inactive for at least
24 hours, including addresses without an account. It preserves active password lockouts and skips
rows locked by requests. Each UTC minute it runs up to four transactions of at most 500 rows per
counter table. It starts only when `AUTHENTICATION_COUNTER_RETENTION_ENABLED=true`.
Enable the sweep after every replica uses the counter lock that tolerates deleted rows. Before
rolling back to a release with the old counter lock, disable the sweep on all replicas and wait for
its workers to stop.
Migration 0008 bounds lock and statement waits. For large tables, provision the same indexes
concurrently before the migration and verify each index is valid and matches its declared shape.

## API

From `openapi/internal/identity-service.yaml` of the installed `@cadenway/contracts`. The account
routes below accept `api-gateway`.

Federated sign-in uses the anonymous Gateway actor with no organization claim. The four endpoints
are `POST /internal/v1/auth/sign-in/federated/start`, `/oauth/callback`, `/saml/callback` and
`/finish` under the same prefix. Start returns a browser binding and authorization URL. Callbacks
return a one-use receipt. Finish rechecks the configured authority, account link and membership
where applicable, then uses the ordinary session and two-step policies.

The sign-in providers (tag `sign-in-providers`, `@cadenway/contracts` 0.60.0): an anonymous
`GET /internal/v1/auth/sign-in-providers` lists the configured providers; under
`/internal/v1/users/{userId}/sign-in-providers`, for the actor `user`, `GET` lists the active
social links with `enabled` and `hasPassword`, `POST /linking` starts a flow of intent `link`
bound to the actor and the session, `POST /linking/finish` redeems its receipt, and
`POST /{provider}/unlink` removes a link. These four routes are account-level: they ignore an
organization the token may carry, as the contract states for gateway routes that require none, and
still require the actor `user`, the account of the path and an open session of it. The OAuth
callback is shared: a receipt of intent `link` carries `intent: link` whatever the provider
answered (a denial or a failed verification is recorded on it), a sign-in receipt carries no
`intent`, and each finish refuses the receipt of the other intent.

| Route                                                                         | Actor       | Success                      | Refusals                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ----------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /internal/v1/auth/sign-in-methods`                                      | `anonymous` | 200                          | 400                                                                                                                                                                                                                                                                                                        |
| `POST /internal/v1/auth/sign-up`                                              | `anonymous` | 202                          | 400, 409 `auth.email-taken`, 422 terms or password, 429 `auth.code-throttled`                                                                                                                                                                                                                              |
| `POST /internal/v1/auth/sign-up/code`                                         | `anonymous` | 202                          | 400, 429 `auth.code-throttled`                                                                                                                                                                                                                                                                             |
| `POST /internal/v1/auth/sign-up/verification`                                 | `anonymous` | 200                          | 400, 422 `auth.code-invalid`, `auth.code-expired`, `auth.sign-up-replaced`                                                                                                                                                                                                                                 |
| `POST /internal/v1/auth/sign-in`                                              | `anonymous` | 200, or 202 with a challenge | 400, 403 `auth.email-not-verified`, 422 `auth.invalid-credentials`, 429 `auth.account-locked`                                                                                                                                                                                                              |
| `POST /internal/v1/auth/sign-in/code`                                         | `anonymous` | 202                          | 400, 429 `auth.code-throttled`                                                                                                                                                                                                                                                                             |
| `POST /internal/v1/auth/sign-in/code/verification`                            | `anonymous` | 200, or 202 with a challenge | 400, 422 `auth.code-invalid`, `auth.code-expired`                                                                                                                                                                                                                                                          |
| `POST /internal/v1/auth/sign-in/challenge/inspection`                         | `anonymous` | 200                          | 400, 422 `auth.challenge-expired`                                                                                                                                                                                                                                                                          |
| `POST /internal/v1/auth/sign-in/challenge/authenticator-app`                  | `anonymous` | 200                          | 400, 422 `auth.challenge-expired`, `auth.two-step-code-invalid`, 429 `auth.two-step-locked`                                                                                                                                                                                                                |
| `POST /internal/v1/auth/sign-in/challenge/backup-code`                        | `anonymous` | 200                          | 400, 422 `auth.challenge-expired`, `auth.two-step-code-invalid`, 429 `auth.two-step-locked`                                                                                                                                                                                                                |
| `POST /internal/v1/auth/sign-in/challenge/security-key/options`               | `anonymous` | 200                          | 400, 422 `auth.challenge-expired`, `auth.security-key-refused`, 429 `auth.two-step-locked`                                                                                                                                                                                                                 |
| `POST /internal/v1/auth/sign-in/challenge/security-key`                       | `anonymous` | 200                          | 400, 422 `auth.challenge-expired`, `auth.security-key-refused`, 429 `auth.two-step-locked`                                                                                                                                                                                                                 |
| `POST /internal/v1/auth/password-reset`                                       | `anonymous` | 202                          | 400, 429 `auth.reset-throttled`                                                                                                                                                                                                                                                                            |
| `POST /internal/v1/auth/password-reset/inspection`                            | `anonymous` | 200                          | 400, 422 `auth.reset-link-expired`                                                                                                                                                                                                                                                                         |
| `POST /internal/v1/auth/password-reset/confirmation`                          | `anonymous` | 200                          | 400, 422 `auth.reset-link-expired`, `auth.password-too-short`, `auth.password-compromised`                                                                                                                                                                                                                 |
| `GET /internal/v1/sessions/{sessionId}/recent-authentication`                 | `user`      | 200, `private, no-store`     | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`                                                                                                                                                                                                                                         |
| `POST /internal/v1/sessions/{sessionId}/reauthentication`                     | `user`      | 200                          | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, 409 `auth.two-step-not-enabled`, 422 `auth.password-incorrect`, `auth.two-step-code-invalid`, `auth.code-invalid`, `auth.code-expired`, 429 `auth.account-locked`, `auth.two-step-locked`                                              |
| `POST /internal/v1/sessions/{sessionId}/reauthentication/email-code`          | `user`      | 202, `no-store`              | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, 429 `auth.code-throttled`                                                                                                                                                                                                              |
| `POST /internal/v1/sessions/{sessionId}/reauthentication/sso`                 | `user`      | 200, `private, no-store`     | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, 422 `auth.sso-reauthentication-failed`, 503 `organization.unavailable`, `auth.federated-unavailable`                                                                                                                                   |
| `POST /internal/v1/sessions/{sessionId}/reauthentication/sso/finish`          | `user`      | 200, `private, no-store`     | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, 409 `auth.two-step-not-enabled`, 422 `auth.sso-reauthentication-expired`, `auth.sso-reauthentication-failed`, `auth.two-step-code-invalid`, 429 `auth.two-step-locked`, 503 `organization.unavailable`                                 |
| `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals`            | `user`      | 200, `no-store`              | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, `http.not-found` (handoff off), 409 `auth.two-step-not-enabled`, 422 `auth.password-incorrect`, `auth.two-step-code-invalid`, `auth.code-invalid`, `auth.code-expired`, 429 `auth.account-locked`, `auth.two-step-locked`              |
| `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso`        | `user`      | 200, `private, no-store`     | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, `http.not-found` (handoff off), 409 `auth.sso-reauthentication-superseded`, 422 `auth.sso-reauthentication-failed`, 503 `organization.unavailable`, `auth.federated-unavailable`                                                       |
| `POST /internal/v1/sessions/{sessionId}/desktop-handoff-approvals/sso/finish` | `user`      | 200, `no-store`              | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, `http.not-found` (handoff off), 409 `auth.two-step-not-enabled`, 422 `auth.sso-reauthentication-expired`, `auth.sso-reauthentication-failed`, `auth.two-step-code-invalid`, 429 `auth.two-step-locked`, 503 `organization.unavailable` |
| `POST /internal/v1/sessions/{sessionId}/desktop-handoffs`                     | `user`      | 200, `no-store`              | 400, 403 `auth.reauthentication-required`, 404 `session.not-found`, `http.not-found` (handoff off)                                                                                                                                                                                                         |
| `POST /internal/v1/auth/desktop-handoffs/redemption`                          | `anonymous` | 200, `no-store`              | 400, 404 `http.not-found` (handoff off), 422 `auth.desktop-handoff-refused`, 503 `organization.unavailable`                                                                                                                                                                                                |
| `GET /internal/v1/users/{userId}`                                             | `user`      | 200, `ETag`                  | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                                  |
| `PATCH /internal/v1/users/{userId}`                                           | `user`      | 200, `ETag`                  | 400, 404 `user.not-found`, 412 `request.version-mismatch`                                                                                                                                                                                                                                                  |
| `GET /internal/v1/users/{userId}/status-message`                              | `user`      | 200, `ETag`                  | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                                  |
| `PUT /internal/v1/users/{userId}/status-message`                              | `user`      | 200, `ETag`                  | 400, 404 `user.not-found`, 412 `request.version-mismatch`                                                                                                                                                                                                                                                  |
| `DELETE /internal/v1/users/{userId}/status-message`                           | `user`      | 204, `ETag`                  | 400, 404 `user.not-found`, 412 `request.version-mismatch`                                                                                                                                                                                                                                                  |
| `POST /internal/v1/status-messages/lookup`                                    | `user`      | 200, `no-store`              | 400                                                                                                                                                                                                                                                                                                        |
| `PUT /internal/v1/users/{userId}/password`                                    | `user`      | 200, `ETag`                  | 400, 403 `auth.reauthentication-required`, 404 `user.not-found`, `session.not-found`, 422 password rules or `auth.password-incorrect`, 429 `auth.account-locked`                                                                                                                                           |
| `POST /internal/v1/users/{userId}/email-change`                               | `user`      | 202                          | 400, 403 `auth.reauthentication-required`, 404, 409 `auth.email-taken`, 422 `auth.email-unchanged`, 429 `auth.code-throttled`                                                                                                                                                                              |
| `POST /internal/v1/users/{userId}/email-change/confirmation`                  | `user`      | 200, `ETag`                  | 400, 404, 409 `auth.email-taken`, 422 `auth.code-invalid`, `auth.code-expired`                                                                                                                                                                                                                             |
| `POST /internal/v1/users/{userId}/deletion`                                   | `user`      | 202, `deleteAt`              | 400, 403 `auth.reauthentication-required`, 404, 409 `account.organization-owner`                                                                                                                                                                                                                           |
| `GET /internal/v1/users/{userId}/two-step-verification`                       | `user`      | 200                          | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                                  |
| `POST .../two-step-verification/disable`                                      | `user`      | 204                          | 400, 403 `auth.reauthentication-required`, 404, 409 `auth.mfa-required-by-organization`                                                                                                                                                                                                                    |
| `POST .../two-step-verification/authenticator-app/setup`                      | `user`      | 200                          | 400, 403 `auth.reauthentication-required`, 404                                                                                                                                                                                                                                                             |
| `POST .../authenticator-app/setup/confirmation`                               | `user`      | 200                          | 400, 404, 422 `auth.two-step-setup-expired`, `auth.two-step-code-invalid`                                                                                                                                                                                                                                  |
| `POST .../two-step-verification/backup-codes/regenerate`                      | `user`      | 200                          | 400, 403 `auth.reauthentication-required`, 404, 409 `auth.two-step-not-enabled`                                                                                                                                                                                                                            |
| `POST .../two-step-verification/security-keys/registration`                   | `user`      | 200                          | 400, 403 `auth.reauthentication-required`, 404, 409 `auth.two-step-not-enabled`, `auth.security-key-limit-reached`                                                                                                                                                                                         |
| `POST .../two-step-verification/security-keys`                                | `user`      | 201, `Location`              | 400, 404, 409 `auth.two-step-not-enabled`, `auth.security-key-limit-reached`, 422 `auth.two-step-setup-expired`, `auth.security-key-refused`                                                                                                                                                               |
| `POST .../security-keys/{securityKeyId}/remove`                               | `user`      | 204                          | 400, 403 `auth.reauthentication-required`, 404 `user.not-found`, `session.not-found`, `security-key.not-found`                                                                                                                                                                                             |
| `GET /internal/v1/auth/sign-in-providers`                                     | `anonymous` | 200                          | None but the guard                                                                                                                                                                                                                                                                                         |
| `GET /internal/v1/users/{userId}/sign-in-providers`                           | `user`      | 200, `no-store`              | 400, 404 `user.not-found`                                                                                                                                                                                                                                                                                  |
| `POST /internal/v1/users/{userId}/sign-in-providers/linking`                  | `user`      | 200, `no-store`              | 400, 403 `auth.reauthentication-required`, 404, 409 `auth.provider-not-enabled`, `auth.provider-already-linked`, 503 `auth.federated-unavailable`                                                                                                                                                          |
| `POST .../sign-in-providers/linking/finish`                                   | `user`      | 201, `Location`              | 400, 404, 409 `auth.provider-not-enabled`, `auth.provider-already-linked`, `auth.provider-account-linked-elsewhere`, 422 `auth.provider-link-expired`, `auth.provider-link-cancelled`, `auth.provider-link-failed`                                                                                         |
| `POST .../sign-in-providers/{provider}/unlink`                                | `user`      | 204                          | 400, 403 `auth.reauthentication-required`, 404 `user.not-found`, `session.not-found`, `sign-in-provider.not-found`, 409 `auth.last-sign-in-method`, 503 `organization.unavailable`                                                                                                                         |

Every route also answers the 401 and 403 of the internal token guard. A 429 carries `Retry-After`.
Every `User` this module answers (the read, the profile patch, the change of password, the
confirmation of an address and the `user` of each issued session) carries the five preferences,
always present since `@cadenway/contracts` 0.50.0: the gateway and the clients read their presence
as the sign that this service saves them. `PATCH /internal/v1/users/{userId}` takes them in the same
merge patch as the profile, each optional; `null` or a value outside the closed enumeration of
`ProfilePatch` answers `400 request.invalid` with an issue on the member.
The sign-ins answer `deletionCancelled` in their `200`, and the answers of a challenge
`trustedDevice` when asked. `403 auth.reauthentication-required` carries `details.methods`:
`[password]` for an account with a password and without two-step verification,
`[authenticator-app]` with it. An account with a verified address and an active social link, and
without a password, uses `[email-code]` or `[email-code-and-authenticator-app]` when enrolled.
The email code is valid for ten minutes and five attempts, and shares the address throttle.
Its purpose, session and verified address bind the hash. Confirmation consumes the code and
refreshes the same session in one transaction after any required authenticator proof. A failed
authenticator proof counts against the two-step lockout and leaves the email code usable.

An account of the company SSO only (verified, without a password, without an active link whose
OAuth provider is configured, with an active SAML link whose connection is configured and whose
membership is active in the local copy) uses `[sso]`, or `[sso-and-authenticator-app]` when
enrolled, once `IDENTITY_SSO_REAUTHENTICATION_ENABLED=true`; until then it uses the email methods.
The start selects the SAML link that opened the session (`sessions.saml_link_id`) while it still
qualifies; it falls back to the other qualifying links, the one whose SAML sign-in was recorded last
first (`saml_account_links.last_used_at`), only for a session that names no link (opened before
0021, or by another sign-in) or once that link is confirmed ineligible: no longer qualifying in the
local copy, its member removed or replaced according to organization-service, or failing the checks
under the locks. Each membership is confirmed with organization-service outside any transaction;
when it cannot be read the start answers `503 organization.unavailable` and never falls back.
When no link holds, it creates no flow and answers `422 auth.sso-reauthentication-failed` while the
account still confirms with SSO (the local copy has not caught up with organization-service), or
`403 auth.reauthentication-required` with the current methods when they changed meanwhile. It
commits a flow bound to the account, the session, that link and the member organization-service
confirmed, which replaces the previous re-authentication flows of the session, unless the start is
older than one of them: a start whose optional `attemptSequence` is lower than that of a flow of the
session still kept (`expires_at` not reached) answers `409 auth.sso-reauthentication-superseded`
and replaces nothing. It is checked after the memberships, so their refusals come first, under the
locks that serialize the starts of the session, with the flows of the session locked before their
expiry is read. A start without one, or with
one at least as high, replaces; a flow started without one holds no order. Its `AuthnRequest`
carries `ForceAuthn="true"` and is built before the flow is issued, at the very `IssueInstant` the
request states (read back from the request); when it cannot be built nothing is replaced. The SAML
callback verifies the response as for a sign-in and additionally requires an `AuthnInstant` no
earlier than that instant, within the clock skew; it issues a
two-minute receipt with `purpose: reauthentication` whatever the outcome, `verified` only when the
subject resolves to the bound link of the bound account. The finish consumes an unexpired, unused
re-authentication receipt once, on every outcome, and commits that before anything else: redeemed in
another session or by another account it answers `auth.sso-reauthentication-expired`, as an
unknown, used or expired receipt does; it then reads the membership from organization-service,
answering `503 organization.unavailable` with the receipt consumed when it cannot, and answers
`auth.sso-reauthentication-failed` unless the assertion verified, the bound link is still
active in its connection, the connection still configured, and organization-service and the local
copy both still name the member bound at the start (a person removed and added again is another
member). Another qualifying link never stands in for the bound one. The sign-in finish refuses a re-authentication receipt. The window is recorded as a primary
proof (`sso`, stored like a password window) or a two-step proof with the authenticator code.

`409 account.organization-owner` and `409 auth.mfa-required-by-organization` carry
`details.organizationIds`, `422 auth.two-step-code-invalid` and `auth.security-key-refused`
`details.remainingAttempts` (`null` where nothing is counted), `429 auth.two-step-locked`
`details.lockedUntil` and `Retry-After`, `409 auth.security-key-limit-reached`
`details.maxSecurityKeys`. `...` stands for `/internal/v1/users/{userId}/two-step-verification`.

Notification delivery jobs call `GET /internal/v1/users/{userId}/notification-recipient` with a
`notification-service` system token that has no organization, role or scopes. The read returns only
the verified current email address, language, IANA time zone and account version from the same
account row. A missing, unverified or scheduled-for-deletion account returns `404 user.not-found`.
An account state the service cannot read returns `503 upstream.unavailable`. All responses carry
`Cache-Control: no-store`. The read appends no event.

Organization calls `GET /internal/v1/users/{userId}/verified-email` to resolve addressed
invitations, and Billing calls it for the e-mail of a sales request. Each caller is accepted only
as its own unscoped system actor: issuer `organization-service` with actor
`{system, organization-service}`, or issuer `billing-service` with actor `{system, billing-service}`.
Another issuer answers `403 auth.issuer-not-allowed`; another actor type or id (the other caller's
included), or a token with an organization, role or scopes, answers `403 auth.actor-not-allowed`.
Identity cannot check that the path names the authenticated actor of the caller's operation: each
caller is bound by the contract to ask only for that account. This read applies the same account
eligibility check and exposes just the current verified email, with the same cache and error policy.

The avatar routes are under `/internal/v1/users/{userId}`. The API gateway reserves an upload
with `POST /avatar/uploads`, reads its state with `GET /avatar/uploads/{uploadId}`, and sets or
clears the reference with `PUT /avatar` and `DELETE /avatar`. The first operation returns a 201
with a reservation location. The writes return 204 and the account ETag. The reservation state and
`GET /avatar-reference` return 200. A self request ignores the organization. To read another
account's opaque reference, the gateway first establishes current member visibility and supplies
the verified organization. Avatar responses are private.

The status message routes (`@cadenway/contracts` 0.48.0) are account-scoped: issuer `api-gateway`,
actor `user` whose id is `userId`, any organization claim ignored. `GET` and `PUT` answer
`CurrentStatusMessage` (`statusMessage`, `null` when there is none or it expired, and `version`,
the status message version, `0` before the first change); the three answer that version as `ETag`
(`"<version>"`), the `204` of `DELETE` the version after the clear. `PUT` takes `StatusMessageInput`
(`icon`, `text`, `clearAfter`, every member required, no other); its `clearsAt` is computed by the
service. A `text` with an unpaired UTF-16 surrogate, which the generated validator accepts but
PostgreSQL cannot store, answers `400 request.invalid` with an issue on `text` before any
transaction. `PUT` and `DELETE` take an optional `If-Match` of one quoted version: another value
answers `400 request.invalid` (issue on `If-Match`); a version that is not the stored one, compared
as a decimal string so that one beyond the safe integers is just another version, answers
`412 request.version-mismatch` with `details.version`. `GET` drops `If-None-Match` and
`If-Modified-Since` and always answers a full `200`: an expiry keeps the version, so a `304` would
keep an expired message in the caller. `GET` and `PUT` read the clock again once their transaction
ended and answer a message whose `clearsAt` passed in between as `null`, with the same version and
`ETag`.

`POST /internal/v1/status-messages/lookup` (`@cadenway/contracts` 0.49.0) reads the status messages
of the members the gateway lists for `GET /v1/members`, `QUERY /v1/members` and
`GET /v1/members/{memberId}`: issuer `api-gateway` only, actor `user`, an organization required
(`403 auth.organization-required` without one). It takes `StatusMessageLookup` (`userIds`, 0 to 100
UUIDs, no other member, else `400 request.invalid`) and answers `StatusMessageLookupResult`: one
item per known account (`userId`, `statusMessage`, `version`), as `GET .../status-message` reads it
for its owner, in no particular order. Repeated and case-equivalent ids give one item; an unknown
or deleted account is omitted; an empty list answers `items: []` without a transaction. Every
answer, refusals of the guard and of the validation included, carries `Cache-Control: no-store`. It
appends no event. One row never fails the others: a row the restore refuses (such as a message
stored at version 0) is logged at `warn` with the account id, its version and the broken rule,
never the text, and answered as `statusMessage: null` at its stored version, or left out without a
readable version; `GET .../status-message` keeps refusing that row.

**Trust boundary.** This service does not decide who may see these messages and does not check the
accounts against its copy of the memberships, which can lag behind organization-service: the
gateway is the authority, calling only after organization-service answered for the verified actor
and organization of the request, and passing only the accounts of that answer. The organization
of the token is required and recorded for tracing (the request log of the kit carries
`organizationId` and `userId`), never compared with the memberships module.

## Events emitted

All appended to the outbox in the transaction of the use case, in a system transaction, with
`organizationId: null`.

| Event                                   | When                                                                                                           | Actor                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `user.signed-up.v1`                     | Each accepted sign-up, again with the next version                                                             | The user                                 |
| `user.email-verified.v1`                | A sign-up address is verified by a Cadenway code or by GitHub's verified primary email                         | The user                                 |
| `user.profile-updated.v1`               | A profile patch changed a member of the profile (never for preferences alone)                                  | The user                                 |
| `user.avatar-changed.v1`                | The account adopts, replaces or clears its opaque avatar reference                                             | The user                                 |
| `user.avatar-upload-abandoned.v1`       | The bounded expiry worker commits a terminal unused upload decision                                            | `system`, identity-service               |
| `user.status-message-changed.v1`        | A save or a clear changed the current status message                                                           | The user                                 |
| `user.password-changed.v1`              | A change (`method: change`) or a reset (`method: reset`) of the password                                       | The user                                 |
| `user.email-changed.v1`                 | The code of a change of address is accepted                                                                    | The user                                 |
| `user.deletion-scheduled.v1`            | The deletion of the account is scheduled                                                                       | The user                                 |
| `user.deletion-cancelled.v1`            | A sign-in of an account whose deletion is scheduled                                                            | The user                                 |
| `user.deleted.v1`                       | The durable job deletes the account at `deleteAt`                                                              | `system`, identity-service               |
| `one-time-code.issued.v1`               | A code is issued (sign-up, sign-up code, sign-in code, change of address)                                      | `system`; the user for an `email-change` |
| `reauthentication-code.issued.v1`       | The current session requests a code at the verified address of a passwordless social account                   | The user                                 |
| `password-reset-link.issued.v1`         | A reset link is issued to a verified account                                                                   | `system`, identity-service               |
| `user.two-step-verification-changed.v1` | Two-step verification turned on or off, its app replaced, its backup codes regenerated, a key added or removed | The user                                 |
| `user.sign-in-provider-linked.v1`       | The link finish links a provider account, with the next version                                                | The user                                 |
| `user.sign-in-provider-unlinked.v1`     | A link is removed, with the next version                                                                       | The user                                 |

The security events carry what their e-mail shows: the address and name of the account, its language
and time zone, and, where the contract says so, the device (read from the `User-Agent` by `bowser`)
and the address of the browser; never a password, a code, a token or a link, but the two restricted
ones. `session.revoked.v1` and `session.opened-on-new-device.v1`, which these flows cause, are
appended by the sessions module in the same transaction.

The avatar facts contain opaque account, asset and upload IDs only. The avatar generation
orders reference changes independently of the account version. Each expiry occurrence selects
up to 100 candidates and rechecks each reservation under its account lock before appending a
terminal fact in the same transaction. The account deletion fact lets Storage retire all of
the deleted account's reservations and images.

`user.status-message-changed.v1` carries the whole message after the change (`icon`, `text`,
`clearAfter`, `clearsAt` in UTC with `Z`), or `statusMessage: null` once cleared, and the status
message version after it, the one the routes answer. A save equal to the current message, a clear
without a current message and an expiry append nothing.

`user.two-step-verification-changed.v1` is appended once per change, with the next version of the
account and its `change` (`enabled`, `disabled`, `authenticator-app-replaced`,
`backup-codes-regenerated`, `security-key-added`, `security-key-removed`), the state after it
(`enabled`, the configured methods, the backup codes left), the key added or removed (id and name),
and the device and address of the browser for the security e-mail; never a secret, a code, a key or
a token. Using a backup code to sign in emits nothing: the sign-in is not a change of the
configuration.

`one-time-code.issued.v1`, `reauthentication-code.issued.v1` and `password-reset-link.issued.v1` are restricted: listed in
`restrictedEvents` from `RESTRICTED_EVENT_NAMES`, they are published on `restricted.<name>` into
`EVENTS_RESTRICTED`, read by notification-service only. They are the only places the code and the
reset token exist in clear, with their outbox rows until the relay publishes them: the relay of
`@cadenway/nest-messaging` then replaces the payload with a redacted envelope in the statement that
marks the row sent, so a requeue never sends it again (a code or a link lost with NATS is replaced
by a new request). The code of a change of address goes to the new address, credited to the user. No
rebuild use case exists yet: no consumer of these events keeps a projection to rebuild.

## Events consumed

None.

## Invariants

- An address is trimmed and lowercased once; every key by address uses that form.
- A password has 12 code points at least, no composition rule, and is refused when in the embedded
  list of compromised passwords (a short repository-authored list until the provenance of the full
  list is decided). The same rules apply to a change and a reset (decision 1 of P2c).
- A verified address cannot be signed up again (`auth.email-taken`); an unverified one keeps its
  account id and takes the new name, password and language, with the next version and one more
  accepted sign-up (a refused sign-up changes nothing).
- The language of a new account is the `language` of its sign-up, a well-formed BCP 47 tag kept
  as sent (see the decisions for malformed and over-long values), `en` when the sign-up carries none (`@cadenway/contracts` 0.61.0); `user.signed-up.v1`, the sign-up
  code and every later e-mail event carry the account's language, and notification-service writes in
  French when the tag, compared without regard to case, is `fr` or starts with `fr-`. Accounts
  created before keep their language.
- The verification is bound to the password of the latest sign-up (`@cadenway/contracts` 0.4.0).
  The code is checked first: a wrong or unusable one answers `auth.code-invalid` or
  `auth.code-expired` whatever `password` holds. With the right code, a `password` that differs
  from the one of the latest sign-up, or no `password` once the address was signed up more than
  once, answers `auth.sign-up-replaced` and the code stops working. Without `password`, an address
  signed up once is verified by its code alone.
- Codes: 6 digits, 10 minutes (`email-verification`, `sign-in`) or 15 (`email-change`), single use,
  stopped by a newer code of the same account and purpose, and by the fifth wrong attempt. A code
  from an older email answers `auth.code-expired`, a wrong one `auth.code-invalid`.
- Code requests (sign-up and change of address included, counted on the new address): one every 30
  seconds per address, whatever the purpose, and 5 at most per address in an hour, whether or not an
  account uses the address; the answer is the same either way.
- Password lockout: per address, account or not; five consecutive failures lock the password
  sign-in for 15 minutes; `remainingAttempts` counts down from 4 to 1; a success resets it. The
  failed current passwords of the re-authentication and of the change count with the sign-ins of
  the address of the account, and both answer `auth.account-locked` during a lockout without
  closing the session; a completed reset ends the count.
- Only a verified account signs in; an address without one answers like a wrong password or code.
- A user reads and changes its own account only; another or unknown id answers `user.not-found`; a
  session of the request that is not an open session of the actor answers `session.not-found`.
- The profile changes by a JSON Merge Patch of the account of the actor: a member left out is kept,
  `null` clears the display name or the job title; the name is trimmed (1 to 120), the display name
  (1 to 60) and the job title (1 to 120) too; the time zone is an IANA name the runtime knows,
  `Europe/Paris` until the person chooses another; the language is `fr`, `en`, `de` or `es`. A patch
  that moves something takes the next version and emits `user.profile-updated.v1` with the whole
  profile and the members that moved; one that moves nothing answers the same version and emits
  nothing. `If-Match`, optional, must name the current version (`request.version-mismatch` with
  `details.version`); `*` matches any.
- The same patch saves the preferences of Compte › Préférences, each alone as the person picks it:
  `dateFormat` (`numeric`, `abbreviated`, `iso`), `weekStart` (`monday`, `sunday`, `saturday`),
  `listDensity` (`compact`, `standard`, `comfortable`), `reducedMotion` and `singleKeyShortcuts`
  (booleans); an account that never set them has `numeric`, `monday`, `standard`, `false` and
  `true`. A patch that moves a preference takes the next version, once whatever else moves, under
  the same `If-Match`; preferences concern the person's own clients and do not travel, so a patch
  that moves only preferences emits nothing and one that also moves the profile emits
  `user.profile-updated.v1` with `changed` naming the profile members only. The theme stays on
  each device and is not stored.
- `passwordChangedAt` is set by the sign-up (and a later sign-up of a pending account), a change and
  a reset; a change and a reset take the next version.
- A change of password checks, in this order, the account and the session, the new password
  (without counting an attempt), for an account with two-step verification a recent proof of the
  session by a second factor (P2c-2), then the current one. It keeps every session open, records a
  recent authentication of the session of the request (a password one, none for an account with
  two-step verification, whose proof stays), ends the recent authentication of the others, and
  drops a pending change of address (decision 3 of P2c).
- A reset link works once, for 30 minutes, from any browser. A newer link of the account, a
  change of address or an authenticated password change voids it. A request answers the same way
  whether or not a verified account uses the address. Requests of an address are throttled apart
  from the codes: 45 seconds and 5 an hour
  (`auth.reset-throttled`). Reading a link does not use it. A reset checks the link first, then the
  new password, which leaves the link usable; it never signs in, closes every session unless
  `closeOtherSessions` is `false` (and ends their recent authentication otherwise), ends the lockout
  of the address, drops a pending change of address, keeps the personal API tokens and a scheduled
  deletion (decision 2 of P2c).
- A change of address needs a recent authentication of the session (decision 4); the new address is
  not the current one and no verified account uses it. The pending change belongs to the session
  that asked: a confirmation from another session, or without a pending change, answers
  `auth.code-invalid`; a newer request replaces it and its code; a change or a reset of the password,
  and the scheduling of the deletion, drop it. A verified account that took the new address since
  the request answers `auth.email-taken` and drops the change; an unverified sign-up of the new
  address ends (its account is deleted). The confirmation makes the new address the verified address
  of the account with the next version, and voids every current code and the current reset link of
  the account; the sessions and the personal API tokens stay (decision 5).
- The deletion is refused to the owner of an organization in the copy of the memberships, checked
  first (`account.organization-owner`), then to a session without a recent authentication. It is
  scheduled 30 days ahead with the next version; every session (the one of the request included) and
  every personal API token are revoked at once, and a pending change of address is dropped. A
  sign-in before the job claims the deletion cancels it, with the next version
  (`deletionCancelled`). At `deleteAt` the job stores a stable UUIDv7 attempt under the account row
  lock. It requests a reservation from Organization outside the SQL transaction, with the
  unscoped Identity system actor. A sign-in waits for that lock and cannot cancel a claimed
  attempt. A definitive owner refusal releases the claim, keeps the account scheduled and checks
  it again an hour later. An uncertain response or a rollback preserves the attempt for replay.
  Only confirmation of the same attempt permits erasure and its outbox write in one transaction.
  Apply Identity migration `0010` and upgrade all Organization membership writers before enabling
  the new Identity workers. The migration's delete trigger leaves scheduled accounts intact when
  a previous worker lacks a confirmed attempt, including after a rollback. Retain the migration
  and rollback images for both services that honor the claims and reservations once work can
  be reserved. Pause account-deletion workers and drain in-flight attempts before restoring
  either database. Reconcile outstanding claims against Organization before resuming the workers.
  Replays use the same attempt and must revalidate with Organization. Keep deletion paused if
  a restore leaves conflicting evidence between the services.
- Erased with the account: the row of `users` (name, address, profile, preferences, status
  message), its password,
  codes, reset links, pending change of address and two-step verification (app, backup codes, keys,
  pending setup and registration, challenge) by their foreign keys, its sessions with their address
  and `User-Agent`, its last organization choice, its trusted devices and its enrollment (the
  sessions module), its personal API
  tokens (the api-tokens module), and the throttles and lockout rows of its address. Kept: the copy
  of its memberships (ids and role), until the `member.removed.v1` organization-service emits on
  `user.deleted.v1` reaches it; the outbox rows of its past events, until their purge after 7 days
  (the restricted ones already redacted); the processed ids of the kit; the logs.
- "Nouvelle connexion": the password and the code sign-ins ask the sessions module to tell of a
  device the account did not use in the last 90 days; the sign-up verification, the first session of
  the account, asks for nothing.
- Two-step verification is on while the account has an authenticator app: turning it on confirms
  an app with one of its codes and draws 10 backup codes, returned once; it turns off by the
  disabling only, which deletes the app, the keys, the backup codes, the pending setup and
  registration and the open challenge, and forgets the trusted devices. Security keys need it on.
- A code of the app is 6 digits for a 30-second step (SHA-1, RFC 6238), accepted one step early or
  late, and once: its time step is recorded and a code of that step or an earlier one is refused,
  in the sign-in challenge as in the re-authentication.
- A backup code is `XXXX-XXXX` of digits and capital letters, typed with or without its dash, in
  any case, and works once.
- A right first factor of an account with two-step verification opens no session: it answers a
  challenge of 10 minutes, the one open challenge of the account (a newer sign-in replaces it),
  which keeps `rememberMe`; only its right answer opens the session, cancels a scheduled deletion
  and counts the device. A device the account trusts skips it.
- The wrong answers of the challenges and of the re-authentications by code of an account count
  together: `remainingAttempts` from 4 to 1, then the fifth locks them for 15 minutes, during which
  even a right answer is refused (`auth.two-step-locked`); a right answer resets the count. A
  wrong code of a setup is not counted. The lockout of the password stays per address.
- The WebAuthn options of a challenge last 5 minutes, the latest replacing the previous; an
  assertion verifies against them, the exact origin of `WEBAUTHN_ORIGINS` (no cross-origin answer,
  no `topOrigin`), the relying party `WEBAUTHN_RP_ID`, the signature, the counter, the key named by
  the answer among the keys of the account, and `userHandle`, when present, equal to the handle of
  the account. A credential id belongs to one account at most.
- For an account with two-step verification, the guarded routes require a recent proof by a second
  factor (`methods: [authenticator-app]`); a password never counts there, neither in the
  re-authentication (refused before it is checked or counted) nor in the change of password (whose
  current password is still required). The setup of an app, the start of a key registration, the
  regeneration of the backup codes, the removal of a key and the disabling require a recent
  authentication; the confirmation of a setup and the registration of a key ride on the one of their
  start.
- Turning two-step verification on ends the windows the other sessions opened with a password; a
  change of the password voids the open challenge and the pending setups and registrations of the
  other sessions, a reset those of every session, and both forget every trusted device, as the
  scheduling of the deletion does.
- The disabling is refused while an organization of the copy of the memberships requires two-step
  verification for the role of the person (`auth.mfa-required-by-organization`); already off, it
  answers `204` without a change.
- The status message belongs to the account, never to an organization: only its owner saves or
  clears it, another or an unknown id answers `user.not-found`, and an organization of the request
  is ignored. Besides its owner, only the gateway's member lookup reads it, for the accounts the
  gateway passes, with the same expiry and unreadable rules (see the trust boundary under API). A
  save names the whole message (pictogram, text, `clearAfter`); the text is stored trimmed, 1 to 80 UTF-16 code units of well-formed UTF-16 on one line, with one visible
  character (neither white space nor U+200B to U+200D, U+2060, U+3164 or U+2800), whether it is
  saved or restored. `clearsAt` is
  computed with the service clock, read once per transaction attempt after the account lock and
  the `If-Match` check, so a write that waited for the lock across local midnight or an expiry
  sees the instant it is actually applied at: 30 minutes, 1 hour or 4 hours of elapsed time after the save,
  the start of the next calendar day in the `timeZone` of the profile for `today` (local midnight,
  or the end of a gap that skips it), `null` for `never`. From its `clearsAt` on, a stored message
  no longer exists for any operation and reads as `null`; nothing runs, moves or is emitted at that
  instant. `If-Match` is checked against the stored status message version under the account lock
  before anything else, so a version read before an expiry still matches. A save equal to the
  current message (same pictogram, trimmed text, `clearAfter` and computed `clearsAt`) and a clear
  without a current message change nothing and answer the same version. A stored message that
  breaks a rule (unreadable) reads as absent, but a clear removes it as it removes a current one.
  Each actual change takes the next status message version, starting from 0, and never moves the
  account `version`.
- A provider identity (provider, issuer, subject) belongs to one account at most through an active
  link, and an account has at most one active link per provider; a revoked identity can be linked
  again, to any account, which reactivates its single row under a new link id. A link is never made by matching addresses: the address of the provider
  account is never compared with the address of the account, and an identity linked elsewhere is
  refused without merging or naming the other account.
- A flow of intent `link` is bound to the account and the session that started it, with a recent
  authentication; its receipt is redeemed once by that account and session only. A receipt of the
  other intent, another account or session, or a used or expired receipt answers
  `auth.provider-link-expired` without being consumed; a matched receipt is consumed whatever the
  finish answers. The finish and the removal lock the account, then the session of the request
  (as its revocation locks it), then the flow and the links: a revocation that committed first
  leaves `session.not-found` and nothing written, a later one waits for the commit. The finish
  selects link receipts only, so it never locks a sign-in receipt a sign-in finish could hold;
  the sign-in finish locks a receipt alone in its first transaction and refuses a link receipt
  there, before it locks any account. The social and SAML sign-in callbacks follow the same order:
  each reads the link without a lock to learn its account, locks the account (and, for SAML, its
  membership), then locks the link and refuses it unless it is still the same active link of that
  account, so a removal or a federated finish that holds the account and waits for the link never
  deadlocks with a callback.
- A flow of intent `link` claimed before its ten-minute deadline can issue its receipt for at least
  two minutes after the claim: the claim keeps the original deadline, while the receipt issuance,
  the restore and the retention of the expiry cleanup (`expires_at`) use that window. A sign-in
  flow keeps its deadline for all three, as the previous release reads it.
- A federated sign-in that opens a session without two-step verification opens its window of
  recent authentication, as the first factor (`password`, like a code sign-in); a trusted device of
  an account with two-step verification opens none and a challenge leaves it to the second factor.
- The display label of a link (`@login` for GitHub, the `email` claim for Google and Microsoft,
  `@preferred_username` for GitLab, `null` without a usable one) is display only. It is captured at
  the link and refreshed, with `last_used_at`, by each federated sign-in through the link that opens
  a session or a challenge: a callback of this release writes the label it captured, `null`
  included (`account_label_captured`), while a receipt of the previous release, which captured
  none, keeps the stored label.
- A flow of intent `link` started before `SOCIAL_SIGN_IN_CONFIG` was emptied still gets its receipt
  of intent `link` at the callback, recording the unavailable provider as a failure, so the gateway
  routes it to the link finish (`auth.provider-link-failed`); a sign-in callback then answers
  `503 auth.federated-unavailable`. A provider that does not answer within the gateway's deadline
  less 500 ms is recorded the same way.
- A social link counts (`enabled`, a remaining method, the callback, the federated finish and the
  answer of its two-step challenge, both under the lock of the link) only while its provider is
  configured with the same issuer and, for Microsoft, the same application (`client_id`), since
  Microsoft gives each application its own subject; a Microsoft link that records none never counts,
  so a receipt or challenge issued under a replaced application opens no session.
- A link is removed only while another sign-in method remains, under the lock of the account: a
  password, another active link that counts, or an active SAML link whose
  connection is configured and whose membership organization-service confirms live, outside the
  transaction, before every check runs again; under the lock the local active membership of that
  organization must be the confirmed member id, the match a SAML sign-in requires, so a member who
  left in between does not count. When the membership cannot be read, the removal fails closed with
  `503 organization.unavailable` and keeps the link. A link that does not count is never refused
  its removal.
- Never logged, never stored in clear by this module: a password, a code, a token, a reset link, the
  pepper, the secret of an app, a backup code, a WebAuthn answer or the token of a challenge or of a
  trusted device.

## Transactions

Each flow runs in system transactions of `SystemAccountsUnitOfWork` (see Decisions). The ports of
the sessions, api-tokens and memberships modules join the transaction of the use case.

- Sign-up: the throttle row of the address is locked first, then the account; the account, its
  password hash, the throttle, the code and the two events commit together. The password is hashed
  before the transaction.
- Code request: the throttle row is locked and written, then a code and its event when an account
  is eligible, in one transaction.
- Verification and code sign-in: the current code is locked; its use, the verification and its
  event, and the session opened by the sessions module commit together. A wrong code is committed
  with its counted attempt, then refused. A sign-up verification with `password` runs in two
  transactions around the password check, as the password sign-in does: the first commits the use
  of the right code and reads the hash; the hash is checked outside any transaction; for the right
  password the second locks the account again and verifies it unless a sign-up replaced it
  meanwhile (`auth.sign-up-replaced`) or another code verified it (`auth.code-invalid`). The right
  code is used up by the first transaction, so a failure after it leaves the person to ask for a
  new code.
- Desktop handoff (lock order: account, then the session revocation generation of the sessions
  module, then the session). The approval runs the transactions of the re-authentication it
  reuses (`Reauthenticate.confirm`, `ReauthenticateWithEmailCode.confirm` with a `ProofRecorder`):
  once the account is locked it locks the generation, and once the proof is accepted it locks the
  open session and replaces the unused approval of that session with one that records the
  generation and the epoch; it opens no window of recent authentication. The approval through the
  company SSO runs `StartSsoReauthentication` and `FinishSsoReauthentication` on a unit of work of
  `desktop_handoff_sso_flows` (`SystemSsoReauthenticationUnitOfWork` with the purpose
  `desktop-handoff-approval`): the start stores the challenge and the epoch with the flow, the SAML
  callback (`CompleteSamlSignIn`), which finds no federated flow for the RelayState, claims and
  completes it with a receipt of `purpose: desktop-handoff-approval`, and the finish
  (`FinishSsoReauthentication.finish` with a `FlowProofRecorder`) consumes the receipt, refuses a
  flow of another epoch or a re-authentication flow as `auth.sso-reauthentication-expired`, and in
  its last transaction locks the account, the generation and the session, then the flow, refuses
  a flow a newer start of the session deleted while the membership was read
  (`auth.sso-reauthentication-expired`), and records the approval of the challenge of the flow, as
  above. The re-authentication finish accepts no desktop approval
  flow. The issue locks the
  account, the generation and the session, then deletes the approval it names only when the
  session, the challenge, the generation, the epoch and the expiry all match, and stores the hash
  of the code, in one transaction; otherwise it answers the methods of
  `auth.reauthentication-required`. The redemption deletes the code in a transaction of its own,
  committed whatever follows; checks the verifier, the epoch and the expiry; reads the issuing
  session and the account outside any lock; verifies a SAML source membership with Organization
  (`503 organization.unavailable` when it cannot); then, in a last transaction, locks the account
  and the generation, refuses a generation other than the code's, then locks the issuing session
  and refuses one that ended or changed its SAML membership, an expiry passed by the database clock
  (`clock_timestamp()`, read once that lock is held) and a scheduled deletion, and opens the
  session with the sessions module. Every refusal of the redemption is the same
  `auth.desktop-handoff-refused`. The guard `DesktopHandoffEnabledGuard` answers
  `404 http.not-found` on the five routes before the body is read while the epoch is unset, and
  each use case refuses the same way if called without it.
- Profile update: the account is locked, `If-Match` checked, and the account and its event commit
  together (`tests/profile.int-spec.ts` proves the rollback).
- Password sign-in: a first transaction locks the lockout row of the address, counts the attempt as
  a failure in advance and commits; the hash is checked outside any transaction; for the right
  password a second transaction locks the lockout row, then the account, and goes on only when the
  hash of the account is still the one checked (`settlePasswordCheck`): it then resets the count,
  opens the session, cancels a scheduled deletion and appends its event. A change, a reset or a new
  sign-up that commits during the check leaves the attempt counted and answers
  `auth.invalid-credentials`, so a session cannot be opened with a password that a reset has just
  replaced. Concurrent attempts of an address are counted one after the other, and the hash never
  holds a pooled connection. The code sign-in locks the account in its one transaction and does the
  same.
- Re-authentication and change of password: the same three steps around the hash (the change adds a
  first transaction that reads the account and the session, and the hash of the new password
  outside any transaction); the last transaction settles the check the same way (a password that
  moved answers `auth.password-incorrect`), records the recent authentication through the sessions
  module and, for a change, writes the hash, the account, the dropped change of address, the end of
  the recent authentication of the other sessions and the event together. For an account with
  two-step verification the last transaction checks again, under the lock of the account, that the
  session still has a recent proof by a second factor, and records none by password: two-step
  verification turned on, or the window ended, during the check of the hash answers
  `auth.reauthentication-required`.
- Two-step challenge: the sign-in transaction that checks the first factor replaces the challenge
  of the account (or, for a trusted device, opens the session). Each answer runs in one transaction:
  the challenge is found by the hash of its token, the account locked, the challenge read again
  `for update`, then the two-step verification locked; a wrong answer is committed with its count
  and then refused; a right one uses the challenge up (and the backup code, or records the time step
  of the code, or the counter and last use of the key), trusts the device when asked, opens the
  session, cancels a scheduled deletion and appends its events together. The options of a key lock
  the same rows and write the WebAuthn challenge of the challenge.
- Two-step verification: each route locks the account, checks the session through the sessions
  module, then locks the two-step verification; the confirmation of an app writes the app, the
  backup codes, the enrollment (sessions module), the end of the password windows of the other
  sessions, the recent authentication of the session, the account and the event together; the
  disabling deletes the factors, forgets the trusted devices and writes the enrollment, the account
  and the event together. The re-authentication by code runs in one transaction, its wrong code
  committed with its count.
- Lock order: the rows of an address (`sign_in_attempts`, `code_requests`,
  `password_reset_requests`) before the account of that address (a change of address locks the
  account, then the code row of the new address, which no verified account holds), the account before
  its two-step rows and its sessions and trusted devices: the lock of the account serializes every
  two-step write of the account, so the order of the rows locked after it is not relied on (an answer
  locks the challenge, then the two-step verification); and the open
  sessions of an account all at once in the order of their ids (sessions module). The reset
  confirmation and the completion of the deletion read the account first to learn its address, lock
  the rows of the address, then lock the account and check it again. The account comes before its
  social and SAML links: the link finish, the removal and the federated finish lock the account,
  then the links, and a social or SAML sign-in callback reads its link unlocked to learn the
  account, locks the account, then the link, and checks it again (`tests/sign-in-providers.int-spec.ts`
  overlaps a social callback with a removal, `tests/auth-flows.int-spec.ts` a SAML callback with
  the finish of another flow of the same identity).
- Re-authentication through the company SSO: the start reads the account, the session and the
  qualifying links in a first transaction, reads each membership from organization-service outside
  any transaction, then, per link, locks the account, the session and the re-authentication flows
  of the session, refuses a start older than a kept one, deletes those flows, locks the link and the local membership, checks them again and inserts the
  flow, in one transaction that rolls back when the link no longer holds. The finish locks the
  account, the session, then the flow of the receipt, and commits its consumption; the membership
  is read outside any transaction; a second transaction locks the account and the session again,
  then the bound link and the membership, then the two-step verification, and records the window. A
  wrong authenticator code is committed with its count. The SAML callback of a re-authentication
  reads the link unlocked and locks only its flow.
- Reset request: the throttle row of the address is locked and written, then the account of the
  address is locked, the previous link replaced, the new one stored and its restricted event
  appended, in one transaction; the token is drawn and the device read before it, whatever the
  address. The lock makes a confirmation of a change of address that commits meanwhile move the
  account away from the lookup, so no link reaches the previous mailbox.
- Reset confirmation: a first transaction reads the link; the new password is checked and hashed
  outside any transaction; the second locks the lockout row of the address, then the account, then
  the link, checks it again, and uses
  it, writes the hash and the account, ends the lockout, drops the change of address, revokes the
  sessions or ends their recent authentication, and appends the events together.
- Change of address: the request locks the account, checks the session, the throttle and writes the
  pending change, the code and its event in one transaction; the confirmation locks the account,
  checks the session, the pending change and the code (a wrong one committed with its attempt),
  deletes an unverified sign-up of the new address, writes the account, voids the codes and the link
  and appends its event in one transaction.
- Scheduling of the deletion: the account is locked; the ownership, the session, the account, the
  revocation of the sessions and of the tokens, the dropped change of address and the events commit
  together.
- Status message: the read runs in a read-only system transaction; the lookup reads all its
  accounts in one statement on the primary key (`id in (...)`), without a lock, in one read-only
  system transaction, and reads the clock once after it for every item. A save or a clearing locks
  the account row (`for update`, the account lock every write takes), checks `If-Match`, reads the
  clock, compares with the current message at that instant and, for an actual change only, writes
  the status columns and `updated_at`, fenced on the previous status message version, and appends
  its event together, in one system transaction of `SystemStatusMessageUnitOfWork`.
- Completion of the deletion: the sweep (`EnqueueDueAccountDeletions`, job `account.deletion-sweep`,
  every 10 minutes in UTC) claims the due accounts with `for update skip locked` and enqueues one
  `account.delete` job per account through the connection of its transaction. The occurrence key
  combines the account and its original due or last check time. The sweep advances the last
  check time for its batch in the same transaction, including already-enqueued occurrences.
  This gives later due accounts a turn even during an authority outage. A new sweep after an
  hour can redrive unfinished work with a new job occurrence and the same durable attempt ID.
  The job reserves that attempt outside SQL, then locks the address rows and the account,
  rechecks the attempt, erases the account and appends `user.deleted.v1` atomically. The
  account-security integration test covers rollback, a stale ownership copy and replay.

## Decisions

- The decisions of the walking skeleton are recorded in `docs/integration.md`; the code cites them
  by number. The decisions of P2c are those of its brief (password rules, reset link, change of
  password, recent authentication, change of address, deletion, security e-mails).
- The use cases run in the system transaction runner of the kit, a reviewed exception: the kit
  README reserves it for "work that crosses organizations or has none: outbox relay, schedules,
  events or routes without an organization", and also says "never use it to serve the request of a
  user". These routes and events have no organization, the tenant runner refuses to run without
  one, and the outbox policy accepts `organizationId: null` in a system transaction only. The
  exception is bounded: the system access touches the tables above, which carry no policy,
  the outbox inserts with `organizationId: null`, and the rows of the other modules each port names
  by session id or account: the sessions and the last choice of the account, its personal API tokens
  in every organization (revoked at the scheduling, erased at the deletion), and the copy of its
  memberships (read by account for the ownership). The contradiction of the kit README is reported
  to cadenway-service-kit.
- One module for users, credentials, codes, links, changes of address and lockout: a sign-up writes
  the account, its password and its code atomically, a reset writes the link, the password and the
  account, and a confirmation of address reads the code and writes the account; splitting them would
  make each flow a chain of cross-module ports without another consumer.
- Common columns: `code_requests`, `password_reset_requests` and `sign_in_attempts` are keyed by the
  address, and `password_credentials` and `email_changes` by the account, without an `id`, since the
  key is their identity; `one_time_codes` and `password_reset_links` have no `version`, since the
  contract fixes the version of a code and of a link at 1.
- Code hashes are HMAC-SHA-256 under a key derived from `PASSWORD_PEPPER` with HKDF, bound to the
  account and the purpose; the argon2 secret is derived from the same pepper under another label.
  A reset token is 256 random bits, hashed with SHA-256 without a key, like a session token: it
  cannot be recovered from its hash. A malformed token answers `auth.reset-link-expired` without a
  lookup.
- `users.sign_up_count` counts the accepted sign-ups of an account (its replacements plus one)
  rather than deriving them from `version`, which any later change of an unverified account would
  move. Migration 0002 backfills it from `version` in one statement: no released version holds an
  account yet (0.2.0 has no accounts module), so 0001 and 0002 ship together and no running version
  can replace a pending account without counting it. Were a version with 0001 but without 0002
  ever deployed, a later migration would recount the unverified accounts whose `version` exceeds
  their count once it stopped.
- A blank display name or job title (spaces only) answers `400 request.invalid`, like a blank name,
  rather than clearing it: the contract clears them with `null` only. A malformed `If-Match` answers
  `400 request.invalid` with one issue on the header (`in: 'header'`, `invalid_format`), the code
  the contract declares, which `parseIfMatch` of `@cadenway/nest-common` raises itself from 0.6.0.
- The time zone is checked against `Intl.supportedValuesOf('timeZone')` of the runtime, and a link
  the runtime still resolves (`Asia/Calcutta`) is accepted as given; a UTC offset (`+01:00`), which
  the runtime also accepts as a time zone, is refused, not being an IANA name. That check, like the
  four languages of the contract, runs in the HTTP adapter: the time zone database is data of the
  runtime, kept at the edge, and the language enumeration is the contract's schema. The domain
  checks that both are set and not too long.
- The `language` of a sign-up is any string in the contract's schema, so no sign-up is refused for
  it. The platform's BCP 47 parser decides what a tag is, not a hand-written pattern: a value for
  which `Intl.getCanonicalLocales` throws counts as none and gives `en` (empty, spaces, control
  characters such as NUL, which PostgreSQL refuses in `text`, `fr-u`, `fr-FR-CA`, an extended
  language subtag such as `zh-yue`, private-use `x-` and grandfathered irregular tags). A valid tag
  is kept exactly as sent. One longer than the 35 characters BCP 47 asks implementations to
  support, the bound of the profile's language too, is reduced to the language, script and region
  `Intl.Locale` reads from it, in their canonical case (`fr-FR-u-ca-gregory-hc-h23-nu-latn-tz-frpar`
  gives `fr-FR`), so its e-mails stay in its language; `en` if even that exceeds 35 characters.
  Migration 0018 moves the column default from `fr` to `en` without rewriting a row; every insert
  writes the language anyway.
- The order of the checks where the contract names none: the account and the session of the request
  (`404`) come before every other refusal of a route of the account, since they address the request.
  For the deletion, the ownership (`409`) is then checked before the recent authentication (`403`),
  as the contract orders them.
- The reset request draws its token and reads the device before its transaction and takes the same
  locks whatever the address, so an address without a verified account differs only by the absence
  of the insert of the link and of its outbox row; no artificial delay is added. The 5-per-hour cap of
  the resets is the contract's and the brief's, left open to the user.
- The pending change of address is not deleted when its session ends: the confirmation requires that
  session to be open and to be the one that asked, so a change of an ended session can never be
  confirmed, and the next request replaces it.
- The unverified sign-up of a new address that a change of address takes is deleted without an
  event: `user.deleted.v1` is the end of a scheduled deletion in the contract, and no event of the
  contract says a pending sign-up ended. organization-service keeps that pending account in its
  directory as an unverified one; this is reported as an open point.
- The device of the security e-mails is read by the shared `bowser` reader of
  `src/infrastructure/`, bound to the `DeviceReader` port of this module, as the sessions module
  binds its own. No place is derived from the address.
- The final deletion runs on `@cadenway/nest-jobs`, a sweep and one job per account, as `cw-jobs`
  prescribes: the business table is the source of truth (`delete_at`, `deletion_checked_at`), the
  sweep claims the due rows and enqueues one job per row, and the job checks the row again before
  acting. A deletion is completed within about 10 minutes of `deleteAt` (the cron, the 40 seconds of
  the evaluation of a schedule, the poll of the worker). An account kept for its ownership is checked
  again an hour after its last check, with a new occurrence key. `account.delete` retries 5 times
  with backoff from 30 seconds up to 10 minutes; a job given up becomes a dead letter of
  `account.delete.dead-letter`, kept 14 days, and the dead-letter watch of the kit logs it at
  `error`: an operator reads the error of the dead letter, fixes the cause, and either waits for the
  sweep to enqueue the account again once the failed job row is purged (about a day,
  `deleteAfterSeconds` plus the daily maintenance of pg-boss) or runs the job again from the pg-boss
  tooling. The jobs pool holds 2 connections of its own, besides the 5 of the application pool.
- Two-step verification (P2c-2) lives in this module: its factors are credentials of the account,
  the challenge replaces the end of a sign-in this module owns, and a deletion erases them by the
  foreign keys of `users`. What the sessions module needs (whether the account has it, the trusted
  devices, the policies) lives there and is written through its public operations in the
  transaction of the use case.
- Keys derived from `PASSWORD_PEPPER` with HKDF-SHA-256, each under its own label: the argon2
  secret, the code hashes, the sealing key of the secrets of the apps
  (`cadenway identity-service authenticator apps v1`) and the backup code hashes
  (`cadenway identity-service backup codes v1`). A secret of an app is sealed with AES-256-GCM, a
  nonce of 96 random bits per seal and the account id as associated data, so a sealed secret copied
  to another account does not open; it is stored as `k1.<nonce>.<ciphertext>.<tag>`, where `k1`
  names the key version.
- Rotating the sealing key would need: a new label (`... authenticator apps v2`) or a new secret
  for `k2`; an adapter that opens both `k1` and `k2` and seals with `k2`; a backfill that opens
  each `k1` secret and seals it again under `k2` in its own transaction; then, once no `k1` row is
  left, a release that drops `k1`. Rotating `PASSWORD_PEPPER` itself would also need the argon2
  hashes, the code hashes and the backup codes rehashed or regenerated, which this module cannot do
  without the person (a new pepper invalidates every password); it is not planned.
- A backup code is 8 symbols of 36 (digits and capital letters), about 41.4 bits (8 × log2 36), not
  the 80 bits an earlier note of the security skill gave. With 5 wrong answers per account before a
  15-minute lockout, shared with the codes of the app, an attacker who already has the password tries
  at most 480 codes a day against 10 valid ones out of 36^8 (about 2.8 × 10^12): less than one chance
  in 500 million a day. A code is stored as HMAC-SHA-256 under its own derived key, bound to the
  account, so a leaked table cannot be checked offline without the pepper.
- The lockout of the two-step answers is stored on `two_step_verifications` (`failed_answers`,
  `locked_until`), per account, not per challenge: a new challenge (a new sign-in with the
  password) does not reset it. The aggregate version of two-step verification is the version of the
  account (`users.version`), which every change takes; the two-step tables carry no version of
  their own.
- The WebAuthn handle of an account is 256 random bits, drawn when two-step verification turns on
  and kept when the app is replaced, unique across accounts; a key registered before a disabling is
  deleted with it, so a handle never outlives its keys.
- User verification is `preferred` and not required (`requireUserVerification: false`): the key is
  a second factor after the password. The origin is checked exactly against `WEBAUTHN_ORIGINS`
  before `@simplewebauthn/server` runs, which refuses a cross-origin answer or one with a
  `topOrigin` that the library alone would accept. `WEBAUTHN_RP_ID` is the host of the web
  application (`app.${DOMAIN}`, `app.cadenway.localhost` locally), which the configuration checks
  is the host of every origin or a parent of it.
- The disabling of an account already without two-step verification answers `204` before the
  policy and the recent authentication: there is nothing to protect, and the contract calls it a
  no-op. A setup started by a session can only be confirmed by that session.
- The status message is a per-account singleton kept in columns of `users`, as the avatar
  reference is (`avatar_id`, `avatar_generation`), rather than in a separate `user_status_messages`
  table: the row lock of the account already serializes its writers, the read is one primary-key
  lookup, and the message is erased with the account. Its version (`status_message_version`) is
  apart from `version` because the Profil form saves the profile with `If-Match` beside the status
  message; it is the `ETag` of its routes and orders `user.status-message-changed.v1`. Expiry is
  computed at read and write time rather than by a job, so nothing is emitted when a message
  expires: a client hides it at `clearsAt`. `clearAfter` is stored with `clearsAt` so that the
  dialog selects the choice again and an identical save is recognized. The start of the next day is
  the first instant whose local date is a later one, found from the offsets the time zone database
  of the runtime gives through `Intl`: the span is cut where the offset changes, and within a
  segment of constant offset the wall clock only moves forward, so its first later date is at its
  local midnight or at its start. That covers a change of offset at midnight, a skipped date and a
  clock set back into the current date right after midnight (America/Goose_Bay on 2010-11-07),
  where a bisection over the local date would miss the first midnight. A stored message that
  breaks a rule of the domain (a text of invisible characters only, written under a laxer rule or
  by hand) is read as absent and logged at `warn` with the account id, never the text: refusing it
  would answer `500` to every read and, since the lock of a save restores the same row, keep its
  owner from replacing it, while absent is what the contract can show and the next save overwrites
  it. It is restored apart from an empty row (unreadable), so that a clear writes the empty columns
  with the next version and its event instead of leaving it for a release or a rollback that would
  read it again and break its response schema. A row the restore refuses outright (a message at
  version 0) still answers `500` to its owner, but the member lookup answers it as `null` at its
  version and the other accounts as usual: one corrupted row must not fail, through the gateway's
  `503`, the Members page of every organization of that account. The pictogram is kept as an
  opaque kebab-case name: the contract validator restricts the saved one to `StatusMessageIcon` and
  returns it as the extensible `StatusMessageIconValue`, and this service has no behavior per
  pictogram, so the domain and the table carry no enumeration of it.
- The preferences are five columns of `users`, like the profile, rather than a separate table or a
  JSON document: they belong to the account, are read with it by every `User` answer, change under
  its row lock and its `version` (the contract says a change of one moves the account version), and
  are erased with it. Each enumeration is `text` with a check (`cw-database-conventions`), and the
  domain (`AccountPreferences`) closes it to the same choices, so a stored account always matches
  the response schema.
- `tests/account-preferences.int-spec.ts` proves, on real PostgreSQL and NATS, the defaults of an
  account written before migration 0013, each preference saved alone with the next version, a
  patch of saved values answering the same version, `412` on a stale `If-Match`, `400` for `null`
  and unknown values, no event for preferences alone, the `changed` of a mixed patch, and the
  checks of 0013, every `200` parsed with the validators of the contract.
- `tests/status-message.int-spec.ts` proves, on real PostgreSQL and NATS, the three routes with
  their `ETag`, `If-Match` and `412`, the computed `clearsAt`, the identical save, the expiry read
  as `null` at the same version without an event, the payload of `user.status-message-changed.v1`
  validated by the contract, the checks of 0012, the rollback of a failed change and the
  publication. `tests/status-message-lookup.int-spec.ts` proves the lookup: the token it accepts,
  `no-store` on every answer, the refused bodies, unknown and repeated accounts, the expiry and an
  unreadable row read as `null` at the same version, a row stored at version 0 answered as `null`
  beside the others, and 100 accounts, validated by the contract.
- `tests/two-step-verification.int-spec.ts` proves, on real PostgreSQL and NATS, the setup and its
  confirmation, a sign-in answering 202 then 200 with a code of the app, a backup code working
  once, a trusted device skipping the challenge and forgotten after a change of the password, a
  security key registered and asserted with a software authenticator for the relying party
  `app.cadenway.localhost` and the origin `http://app.cadenway.localhost`, 5 wrong answers then
  429, the disabling refused under a policy, the organization withheld from a policy-bound member,
  one event per change, the rollback and redelivery, and no secret in the logs.
- `tests/desktop-handoff.int-spec.ts` proves, on real PostgreSQL and NATS with the epoch 7, the
  approval by a password and by a code of the app, one unused approval per session, the issue of a
  code stored as its hash, its redemption for a persistent `Cadenway Desktop` session in the
  organization of the issuing session, the replay, a wrong verifier, concurrent redemptions, an
  expired code, another epoch, the SAML source membership verified (ended, unverifiable, active),
  and the races of the generation and of the issuing session: an advance or a sign-out committed
  before the approval, the issue or the redemption, or while it waits for the lock of the
  generation (held by a second connection), refuses it, and one committed after the session opened
  ends it with the others or, for a sign-out, leaves it open. It also proves the approval through
  the company SSO against a signed SAML identity provider: the flow stored apart, the receipt of
  `purpose: desktop-handoff-approval` that neither the re-authentication finish nor a replay takes,
  no window opened, the code issued and redeemed; a re-authentication receipt refused and still
  usable for its window; a flow of another epoch refused; a finish superseded by a newer start while it read the membership
  refused, the newer approval kept; and the refusals of the start, its
  `attemptSequence` ordered apart from the re-authentication flows. `tests/auth-flows.int-spec.ts`
  checks the five routes answer `404 http.not-found` with the epoch unset.
- `tests/auth-flows.int-spec.ts` proves each authentication route, the events and their routes, the
  binding of the verification to the password of the latest sign-up, concurrent attempts, the
  rollback of a unit of work, the redaction of a sent code in the outbox, and the absence of secrets
  from the logs; `tests/account-security.int-spec.ts` proves every route of the security of the
  account with its success and error codes, the lockout shared with the sign-in, the windows of
  recent authentication, the reset link on `restricted.` only and redacted once sent, the change of
  address bound to its session, the scheduling, the cancellation by a sign-in, the completion by the
  durable job with its check of the ownership, "Nouvelle connexion", and the absence of passwords,
  codes, tokens and reset links from the logs, on real PostgreSQL and NATS. Both read codes and links
  from `EVENTS_RESTRICTED`, as notification-service does.
