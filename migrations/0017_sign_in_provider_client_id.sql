-- Expand only. The nullable columns are metadata-only changes and their checks are added NOT VALID,
-- so the short table locks do not scan "federated_account_links" or "federated_sign_in_flows":
-- every existing row has no client id. Microsoft issues a different subject per application
-- (OAuth client id), so a link callback records on its flow, beside the state the previous release
-- compares whole, the application that verified the identity; the link finish refuses a Microsoft
-- receipt without one or with another than the configured one, and each link records it. Existing
-- rows stay null and are not backfilled: production configures GitHub only, whose subject does not
-- depend on the application, and a Microsoft link without one counts as not configured until it is
-- linked again. The running version neither reads nor writes the columns; an older binary keeps
-- working on this schema after a rollback.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "federated_account_links"
  ADD COLUMN "client_id" text,
  ADD CONSTRAINT "federated_account_links_client_id_check" CHECK ("federated_account_links"."client_id" is null or char_length("federated_account_links"."client_id") between 1 and 512) NOT VALID;--> statement-breakpoint
ALTER TABLE "federated_sign_in_flows"
  ADD COLUMN "client_id" text,
  ADD CONSTRAINT "federated_sign_in_flows_client_id_check" CHECK ("federated_sign_in_flows"."client_id" is null or char_length("federated_sign_in_flows"."client_id") between 1 and 512) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
