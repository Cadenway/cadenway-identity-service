-- Expand only. Nullable columns and a constant default are metadata-only changes, and the checks
-- are added NOT VALID, so the short table lock does not scan "users": every existing row holds
-- them (no message, version 0) and PostgreSQL checks every inserted or updated row.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "users"
  ADD COLUMN "status_message_icon" text,
  ADD COLUMN "status_message_text" text,
  ADD COLUMN "status_message_clear_after" text,
  ADD COLUMN "status_message_clears_at" timestamp with time zone,
  ADD COLUMN "status_message_version" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "users_status_message_version_check" CHECK ("users"."status_message_version" >= 0) NOT VALID,
  ADD CONSTRAINT "users_status_message_members_together" CHECK (("users"."status_message_icon" is null) = ("users"."status_message_text" is null) and ("users"."status_message_icon" is null) = ("users"."status_message_clear_after" is null)) NOT VALID,
  ADD CONSTRAINT "users_status_message_clear_after_check" CHECK ("users"."status_message_clear_after" is null or "users"."status_message_clear_after" in ('30-minutes', '1-hour', '4-hours', 'today', 'never')) NOT VALID,
  ADD CONSTRAINT "users_status_message_clears_at_check" CHECK (case when "users"."status_message_clear_after" is null then "users"."status_message_clears_at" is null else ("users"."status_message_clear_after" = 'never') = ("users"."status_message_clears_at" is null) end) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
