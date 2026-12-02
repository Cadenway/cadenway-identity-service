-- Expand only. The two nullable columns of "federated_account_links" are metadata-only changes and
-- their check is added NOT VALID, so the short table lock does not scan the table: every existing
-- row has no label. The unique indexes on active links only
-- (federated_account_links_active_identity_unique, federated_account_links_active_provider_unique)
-- are declared in the schema but not built here, and the former unique index on every identity
-- digest (federated_account_links_identity_hash_unique) is not dropped here: src/migrate.ts builds
-- the new indexes with CREATE INDEX CONCURRENTLY once this transaction committed, then drops the
-- former one concurrently, so an identity digest stays unique at every moment and no write waits
-- for a scan. The running version never inserts a link and reads neither column; an older binary
-- keeps working on this schema after a rollback.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "federated_account_links"
  ADD COLUMN "account_label" text,
  ADD COLUMN "last_used_at" timestamp with time zone,
  ADD CONSTRAINT "federated_account_links_account_label_check" CHECK ("federated_account_links"."account_label" is null or char_length("federated_account_links"."account_label") between 1 and 254) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
