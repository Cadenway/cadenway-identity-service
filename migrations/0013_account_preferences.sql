-- Expand only. Columns with a constant default are metadata-only changes, so existing accounts read
-- the defaults of the contract without a rewrite, and the checks are added NOT VALID, so the short
-- table lock does not scan "users": every existing row holds them (the defaults) and PostgreSQL
-- checks every inserted or updated row. The running version neither reads nor writes the columns.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "users"
  ADD COLUMN "date_format" text DEFAULT 'numeric' NOT NULL,
  ADD COLUMN "week_start" text DEFAULT 'monday' NOT NULL,
  ADD COLUMN "list_density" text DEFAULT 'standard' NOT NULL,
  ADD COLUMN "reduced_motion" boolean DEFAULT false NOT NULL,
  ADD COLUMN "single_key_shortcuts" boolean DEFAULT true NOT NULL,
  ADD CONSTRAINT "users_date_format_check" CHECK ("users"."date_format" in ('numeric', 'abbreviated', 'iso')) NOT VALID,
  ADD CONSTRAINT "users_week_start_check" CHECK ("users"."week_start" in ('monday', 'sunday', 'saturday')) NOT VALID,
  ADD CONSTRAINT "users_list_density_check" CHECK ("users"."list_density" in ('compact', 'standard', 'comfortable')) NOT VALID;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
