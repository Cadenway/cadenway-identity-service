-- Expand only. The new tables are empty and their indexes are built with them. The column of
-- "api_tokens" has a constant default, a metadata-only change, and its check is added NOT VALID,
-- so the short table lock does not scan "api_tokens": every existing row holds the default 0 and
-- PostgreSQL checks every written row. The indexes of the live tables "sessions"
-- (sessions_organization_id_index) and "organization_choices"
-- (organization_choices_organization_id_index) are declared in the schemas but not built here:
-- src/migrate.ts builds them with CREATE INDEX CONCURRENTLY once this transaction committed
-- (finishConcurrentIndexes), so no write of those tables waits for a scan. The running version
-- neither reads nor writes what this migration adds. The four tenant tables get their forced
-- policy by hand, as drizzle-kit only enables it.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "organization_tombstones" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"deleted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organization_tombstones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_deletion_recoveries" (
	"id" text PRIMARY KEY NOT NULL,
	"cursor" text,
	"scan_cursor" text,
	"scan_started_at" timestamp with time zone,
	"last_full_scan_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_deletion_recoveries_id_check" CHECK ("organization_deletion_recoveries"."id" = 'deleted-organizations'),
	CONSTRAINT "organization_deletion_recoveries_cursor_check" CHECK ("organization_deletion_recoveries"."cursor" is null or char_length("organization_deletion_recoveries"."cursor") between 1 and 1024),
	CONSTRAINT "organization_deletion_recoveries_scan_cursor_check" CHECK ("organization_deletion_recoveries"."scan_cursor" is null or ("organization_deletion_recoveries"."scan_started_at" is not null and char_length("organization_deletion_recoveries"."scan_cursor") between 1 and 1024))
);
--> statement-breakpoint
CREATE TABLE "organization_deletion_states" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"deletion_sequence" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"erased_at" timestamp with time zone,
	"erasure_attempts" integer DEFAULT 0 NOT NULL,
	"next_erasure_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_deletion_states_status_check" CHECK ("organization_deletion_states"."status" in ('none', 'scheduled', 'cancelled', 'deleted')),
	CONSTRAINT "organization_deletion_states_sequence_check" CHECK ("organization_deletion_states"."deletion_sequence" >= 0),
	CONSTRAINT "organization_deletion_states_erasure_attempts_check" CHECK ("organization_deletion_states"."erasure_attempts" >= 0),
	CONSTRAINT "organization_deletion_states_tombstone_check" CHECK (("organization_deletion_states"."status" = 'deleted') = ("organization_deletion_states"."deleted_at" is not null) and ("organization_deletion_states"."erased_at" is null or "organization_deletion_states"."deleted_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "organization_deletion_states" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_session_clearances" (
	"organization_id" uuid NOT NULL,
	"deletion_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	CONSTRAINT "organization_session_clearances_organization_id_deletion_id_pk" PRIMARY KEY("organization_id","deletion_id"),
	CONSTRAINT "organization_session_clearances_attempts_check" CHECK ("organization_session_clearances"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "organization_session_clearances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "session_deletion_clearances" (
	"deletion_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_deletion_clearances_deletion_id_session_id_pk" PRIMARY KEY("deletion_id","session_id")
);
--> statement-breakpoint
ALTER TABLE "session_deletion_clearances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "api_token_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "organization_deletion_states_erasure_due_index" ON "organization_deletion_states" USING btree ("next_erasure_at","organization_id") WHERE "organization_deletion_states"."deleted_at" is not null and "organization_deletion_states"."erased_at" is null;--> statement-breakpoint
CREATE INDEX "organization_session_clearances_due_index" ON "organization_session_clearances" USING btree ("next_attempt_at","organization_id","deletion_id") WHERE "organization_session_clearances"."completed_at" is null;--> statement-breakpoint
CREATE INDEX "session_deletion_clearances_organization_id_index" ON "session_deletion_clearances" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_api_token_generation_check" CHECK ("api_tokens"."api_token_generation" >= 0) NOT VALID;--> statement-breakpoint
CREATE POLICY "organization_tombstones_organization_isolation" ON "organization_tombstones" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
CREATE POLICY "organization_deletion_states_organization_isolation" ON "organization_deletion_states" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
CREATE POLICY "organization_session_clearances_organization_isolation" ON "organization_session_clearances" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
CREATE POLICY "session_deletion_clearances_organization_isolation" ON "session_deletion_clearances" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
ALTER TABLE "organization_tombstones" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_deletion_states" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_session_clearances" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "session_deletion_clearances" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
