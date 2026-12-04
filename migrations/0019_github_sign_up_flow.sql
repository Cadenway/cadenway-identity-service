-- Expand only. Existing flows have no sign-up language; older binaries do not read or write this
-- nullable column and continue to work after rollback. The check is added without scanning the live
-- table, and applies to new and updated rows. No data backfill is needed.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "federated_sign_in_flows"
  ADD COLUMN "signup_language" text,
  ADD CONSTRAINT "federated_sign_in_flows_signup_language_check" CHECK ("federated_sign_in_flows"."signup_language" is null or char_length("federated_sign_in_flows"."signup_language") between 1 and 35) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
