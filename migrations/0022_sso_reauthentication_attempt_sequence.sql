-- Expand only. The nullable column is a metadata-only change, and the check is added without
-- scanning "federated_sign_in_flows": it applies to new and updated rows, and every existing row
-- holds null, which the start of the re-authentication at the company SSO treats as a flow without
-- order. An older binary neither reads nor writes the column and keeps working on this schema after a
-- rollback; no data backfill or destructive step is needed.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "federated_sign_in_flows" ADD COLUMN "reauthentication_attempt_sequence" bigint;--> statement-breakpoint
ALTER TABLE "federated_sign_in_flows" ADD CONSTRAINT "federated_sign_in_flows_reauthentication_attempt_sequence_check" CHECK ("federated_sign_in_flows"."reauthentication_attempt_sequence" is null or ("federated_sign_in_flows"."reauthentication_attempt_sequence" between 1 and 9007199254740991 and jsonb_exists("federated_sign_in_flows"."state", 'reauthentication'))) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
