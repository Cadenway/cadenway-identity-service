-- Expand only. The nullable column is a metadata-only change and its check is added NOT VALID, so
-- the short table lock does not scan "federated_account_links": every existing row has no client
-- id. Each link made from this release records the application (OAuth client id) it was made
-- through; Microsoft issues a different subject per application, so a Microsoft link counts only
-- through its own. Existing rows stay null and are not backfilled: production configures GitHub
-- only, whose subject does not depend on the application, and a Microsoft link without one counts
-- as not configured until it is linked again. The running version neither reads nor writes the
-- column; an older binary keeps working on this schema after a rollback.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "federated_account_links"
  ADD COLUMN "client_id" text,
  ADD CONSTRAINT "federated_account_links_client_id_check" CHECK ("federated_account_links"."client_id" is null or char_length("federated_account_links"."client_id") between 1 and 512) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
