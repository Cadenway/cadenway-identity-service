# Organization deletions

## Purpose

The deletion of an organization as identity-service follows it (gap B12, `@cadenway/contracts`
0.56.0, "Deletion of an organization" of `openapi/internal/identity-service.yaml` and "Ordering of
the deletion events" of `asyncapi/organization-service.yaml`):

- the deletion state of each organization, ordered by `deletionSequence`, with the tombstone of an
  organization deleted for good;
- the housekeeping of a scheduling: the session contexts that hold the organization leave it, once
  per `deletionId`, each with `session.organization-changed.v1`;
- the erasure, at the final deletion, of the data of the organization the other modules keep: its
  personal API tokens, the last choices that name it, its authentication policy, its realtime
  tickets, its SAML links and replay markers, and the copy of its memberships;
- the recovery of missed final deletions from `GET /internal/v1/deleted-organizations` of
  organization-service.

It does not cut the access: organization-service's membership proof refuses an organization whose
deletion is pending from the commit of the scheduling. It does not fence the personal API tokens
either: the api-tokens module does, synchronously, by `apiTokenGeneration`.

## Public entry points

| Entry point | Consumers |
| ----------- | --------- |
| None        | None      |

`OrganizationDeletionsModule` is imported by `src/app.module.ts` only and exports nothing. It binds
its own ports to `RecordDeletedOrganization` and `EraseOrganizationMemberships` of the memberships
module, `ClearOrganizationSessions`, `EndOrganizationSessions` and `EraseOrganizationSessionData` of the
sessions module,
`EraseOrganizationApiTokens` of the api-tokens module and `EraseOrganizationSamlData` of the
accounts module.

## Owned tables

| Table                              | Key                              | Organization scoping                                  |
| ---------------------------------- | -------------------------------- | ----------------------------------------------------- |
| `organization_deletion_states`     | `organization_id`                | `organization_id`, policy of the kit, enabled, forced |
| `organization_session_clearances`  | `(organization_id, deletion_id)` | `organization_id`, policy of the kit, enabled, forced |
| `organization_deletion_recoveries` | `id` (`deleted-organizations`)   | None: the cursor of the recovery, no policy           |

Created by `migrations/0014_organization_deletion.sql`, which forces the two policies by hand. A
state row holds the last transition applied (`none`, `scheduled`, `cancelled`, `deleted`), the
highest `deletion_sequence` applied, the tombstone (`deleted_at`, never removed) and the end of the
erasure (`erased_at`); `erasure_attempts` and `next_erasure_at` pace the recovery of an erasure
that did not finish, which reads through the partial index on `(next_erasure_at, organization_id)`.
A clearance row records its end (`completed_at`) and, while pending, the pace of its recovery
(`attempts`, `next_attempt_at`, read through a partial index on the pending rows); the sessions it cleared are recorded by the
sessions module (`session_deletion_clearances`). The recovery row holds the cursor of the tail of
the export and the state of its daily full scan (`scan_started_at`, `scan_cursor`,
`last_full_scan_at`).

## API

None.

## Events emitted

None directly. `ClearOrganizationSessions` of the sessions module appends
`session.organization-changed.v1` for each session that leaves the organization.

## Events consumed

| Event                                | Durable consumer                                          | Effect                                                                        |
| ------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `organization.deletion-scheduled.v1` | `identity-service__apply-organization-deletion-scheduled` | State by sequence; the clearing of the session contexts once per `deletionId` |
| `organization.deletion-cancelled.v1` | `identity-service__apply-organization-deletion-cancelled` | State by sequence only: nothing to restore                                    |
| `organization.deleted.v1`            | `identity-service__apply-organization-deleted`            | Tombstones, then the erasure in batches                                       |

- Registered only while `IDENTITY_ORGANIZATION_DELETION_ENABLED` is `true` (default `false`), with
  the default `deliverPolicy: 'all'`. Each delivery runs in the tenant transaction the deduplicator
  of the kit opens for the organization of its envelope, which records its event id.
- Grants: the `identity` NATS user may create, read, pull from and acknowledge on these three
  consumers by their exact names and filters (`evt.organization.deletion-scheduled.v1`,
  `evt.organization.deletion-cancelled.v1`, `evt.organization.deleted.v1`), as `compose.dev.yaml`
  shows. cadenway-ops grants them in every environment before the flag is turned on.
- Redelivery: the schedule of the copy of the memberships (1 s, 5 s, 30 s, 2 min, 10 min, 30 min,
  then every hour, 32 deliveries, about 25 h 43 min); a dead letter goes to `EVENTS_DLQ`. A final
  deletion given up is made up by the recovery; a scheduling given up leaves session contexts that
  the membership proof already refuses.

## Invariants

- A scheduling or a cancellation changes the state only when its `deletionSequence` is greater
  than the highest applied; the version of the organization never orders them.
- The housekeeping of a scheduling runs whatever the sequence, once per `deletionId`
  (`organization_session_clearances`), and never restores anything.
- `organization.deleted.v1`, or a tombstone of the export, is final: once applied, every later
  event of the organization changes nothing here, and the tombstone of the copy of the memberships
  drops its late member events and transfers of ownership.
- The erasure runs only for an organization deleted for good, emits no event per erased row, and
  is recorded once (`erased_at`).
- The personal API tokens are fenced by `apiTokenGeneration` at every introspection, not by these
  events, so they are not revoked at the scheduling.

## Transactions

- The three handlers run in the tenant transaction of the deduplicator, which
  `TenantOrganizationDeletionsUnitOfWork` joins: the state row is locked (inserted first when
  missing, so two events of one organization serialize), and the clearance record, the tombstone of
  the copy of the memberships (`RecordDeletedOrganization` joins the same transaction) and the jobs
  commit with the processed event id, or not at all.
- `organization.session-clearance` (payload `deletionId`, occurrence key `deletionId`) is keyed by
  its clearance row: a completed or unknown clearance does nothing, so a job delivered again emits
  nothing; otherwise it clears the sessions open at the time of each batch in batches of 100, each
  one system transaction of the sessions module with its events and the record of each session it
  cleared for that deletion, then records the end. A retry skips the sessions recorded for the
  deletion, so none gets a second event and one that chose the organization again since keeps it.
  A session already ended by the inactivity of the organization is left as it is. A clearance
  still pending an hour after its scheduling is enqueued again by the recovery, then 2, 4, 8, 16
  hours and every day after, each attempt under its own key
  (`clearance:<deletionId>:attempt:<n>`), unless its organization is deleted for good meanwhile
  (the erasure settles the sessions then).
- `organization.erasure` (no payload, occurrence key `erasure`) runs in the organization context of
  its job. First `EndOrganizationSessions` settles, by system batches of 100, every session
  neither revoked nor expired that still names it: one idle beyond the inactivity of its policy is
  closed for good (no event), so that losing the policy cannot revive it under the 720 minutes of a
  session without organization, and an open one leaves it with its event. Then each eraser deletes
  its rows in batches of 500, each in its own tenant transaction, in this order: personal API
  tokens, session data (choices, tickets, session clearances, and last the policy, only once no
  unended session names the organization: otherwise the batch fails and the job retries), SAML
  data, memberships; last, the state records the erasure. A retry resumes with what is left.
- `organization.deletion-recovery` runs every 10 minutes in UTC, and once at start-up, while the
  flag is on. It reads the export outside any transaction, signed as the system actor
  `identity-service` without organization, applies each tombstone as the event does in the
  organization context of that organization, stores the cursor after each page in a system
  transaction (keeping the cursor of the last page, read again next time). The tail alone never
  sees a tombstone that appears behind its cursor without an event, so once a day (24 hours after
  the start of the last full scan) the recovery also reads the whole export from its first page,
  checkpointing `scan_cursor` after each page; an interrupted scan resumes from its checkpoint, and
  `last_full_scan_at` records its start once it reaches the end. A stored cursor that
  organization-service refuses (`400 request.invalid`) is dropped and the export read again from
  its first page, with a warning. Before the export, and whether or not it answers, the recovery
  enqueues again each unfinished erasure whose next attempt is due: an hour after the deletion,
  then 2, 4, 8, 16 hours and every day after, each attempt with its own occurrence key
  (`retry:<attempt>`), the earliest due first, so an erasure that keeps failing never holds back
  the others.
- While `IDENTITY_ORGANIZATION_DELETION_ENABLED` is off, a clearance or recovery job still queued
  completes without doing anything; an erasure job still runs, since it acts only on an
  organization whose tombstone was recorded.
- The two erasure queues retry 5 times with backoff from 30 seconds; their dead letters
  (`organization.session-clearance.dead-letter`, `organization.erasure.dead-letter`) are kept
  14 days. An operator reads the error, fixes the cause; the recovery enqueues an unfinished
  erasure again by itself.

## Decisions

- **Rollback.** This release is the minimum rollback target of identity-service once
  organization-service turns `ORGANIZATION_DELETION_ENABLED` on: the fence of the personal API tokens
  by `apiTokenGeneration` lives here (stored at creation, compared at every introspection). A
  previous release ignores the generation, so a token created before a cancellation would work
  again. Before that flag is ever on, roll back freely; after it, roll forward only, or keep this
  release as the floor.

- A module of its own, at the top of the graph: it imports memberships, sessions, api-tokens and
  accounts and nobody imports it. The copy of the memberships keeps its own tombstone
  (`organization_tombstones`), since the memberships module cannot depend on this one.
- The housekeeping is a job rather than work in the handler: `session.organization-changed.v1`
  carries no organization, and the kit refuses an event without organization in the tenant
  transaction of the deduplicator.
- The clearing of the session contexts is recorded per `deletionId` in a table, not only by the
  occurrence key of its job, which holds a day.
- The personal API tokens are not revoked at the scheduling: the contract makes it optional, and a
  late scheduling after a cancellation would otherwise revoke tokens created after it. The final
  deletion erases them.
- The sessions themselves are not erased, only made to leave the organization: they belong to
  accounts. A SAML session of the organization keeps its source binding and fails its membership
  proof until it expires.
- The tombstone of the copy of the memberships, the member events and the opening of a session
  serialize on an advisory lock of the organization (see the memberships module): no membership is
  written, and no session opens in the organization, after the tombstone commits; what came before
  is erased or settled.
- The indexes this release adds on the live tables `sessions` and `organization_choices` are
  built concurrently by `src/migrate.ts` after the migrations, not in migration 0014.
- `tests/organization-deletion.int-spec.ts` proves on real PostgreSQL and NATS the fence of the
  tokens by generation, the order by sequence with a cancellation first, the clearing once per
  deletion with its events and the end of the clearance, the refusal of a token of a refused
  organization as `organization.not-found`, the erasure and the drop of every later event, and the
  recovery from the export from its start after a refused cursor.
