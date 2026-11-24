-- Expand only. Nullable columns and a constant default are metadata-only changes, and the checks
-- are added NOT VALID, so the short table lock does not scan "users": every existing row holds
-- them (no message, generation 0) and PostgreSQL checks every inserted or updated row.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "users"
  ADD COLUMN "status_message_icon" text,
  ADD COLUMN "status_message_text" text,
  ADD COLUMN "status_message_clears_at" timestamp with time zone,
  ADD COLUMN "status_message_generation" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "users_status_message_generation_check" CHECK ("users"."status_message_generation" >= 0) NOT VALID,
  ADD CONSTRAINT "users_status_message_icon_with_text" CHECK (("users"."status_message_icon" is null) = ("users"."status_message_text" is null)) NOT VALID,
  ADD CONSTRAINT "users_status_message_clears_at_requires_text" CHECK ("users"."status_message_clears_at" is null or "users"."status_message_text" is not null) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
