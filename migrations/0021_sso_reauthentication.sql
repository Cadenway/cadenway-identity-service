-- Expand only. The two nullable columns are metadata-only changes, so the short table locks do not
-- scan "saml_account_links" or "sessions": existing links have no recorded use and existing
-- sessions name no SAML link, which the re-authentication at the company SSO treats as a session
-- that names none. The partial index federated_sign_in_flows_reauthentication_session_index is
-- declared in the schema but not built here: src/migrate.ts builds it with CREATE INDEX
-- CONCURRENTLY once this transaction committed, so no write of the flows waits for a scan. An older
-- binary neither reads nor writes the new columns and keeps working on this schema after a rollback.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "saml_account_links" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "saml_link_id" uuid;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
