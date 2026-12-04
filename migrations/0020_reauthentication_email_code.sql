-- Expand only. Existing rows keep a null session id and remain valid. The wider purpose check is
-- added without scanning the table and applies to new and updated rows. An older binary continues
-- to use its existing purposes after rollback; no data backfill or destructive step is needed.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "one_time_codes" DROP CONSTRAINT "one_time_codes_purpose_check";--> statement-breakpoint
ALTER TABLE "one_time_codes" ADD COLUMN "session_id" uuid;--> statement-breakpoint
ALTER TABLE "one_time_codes" ADD CONSTRAINT "one_time_codes_purpose_check" CHECK ("one_time_codes"."purpose" in ('email-verification', 'sign-in', 'email-change', 'reauthentication')) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
