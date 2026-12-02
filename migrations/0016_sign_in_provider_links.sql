-- Expand only. The nullable columns and the boolean with a constant default are metadata-only
-- changes and the checks are added NOT VALID, so the short table locks do not scan
-- "federated_account_links" or "federated_sign_in_flows": every existing row has no label and
-- account_label_captured false. The unique index on every identity digest stays: linking an
-- identity again reactivates its single row. The partial unique index of one active link per
-- account and provider (federated_account_links_active_provider_unique) is declared in the schema
-- but not built here: src/migrate.ts builds it with CREATE INDEX CONCURRENTLY once this transaction
-- committed, so no write of the table waits for a scan. The running version never inserts a link
-- and reads none of the new columns; an older binary keeps working on this schema after a
-- rollback.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "federated_account_links"
  ADD COLUMN "account_label" text,
  ADD COLUMN "last_used_at" timestamp with time zone,
  ADD CONSTRAINT "federated_account_links_account_label_check" CHECK ("federated_account_links"."account_label" is null or char_length("federated_account_links"."account_label") between 1 and 254) NOT VALID;--> statement-breakpoint
ALTER TABLE "federated_sign_in_flows"
  ADD COLUMN "account_label" text,
  ADD COLUMN "account_label_captured" boolean DEFAULT false NOT NULL,
  ADD CONSTRAINT "federated_sign_in_flows_account_label_check" CHECK ("federated_sign_in_flows"."account_label" is null or char_length("federated_sign_in_flows"."account_label") between 1 and 254) NOT VALID,
  ADD CONSTRAINT "federated_sign_in_flows_account_label_captured_check" CHECK ("federated_sign_in_flows"."account_label" is null or "federated_sign_in_flows"."account_label_captured") NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
