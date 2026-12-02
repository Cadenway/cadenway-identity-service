-- Expand only. The new table is empty and its index is built with it; no existing table changes.
-- The running version neither reads nor writes it, and an older binary keeps working on this
-- schema after a rollback. The tenant table gets its forced policy by hand, as drizzle-kit only
-- enables it.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "member_activity_windows" (
	"organization_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_active_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_activity_windows_organization_id_member_id_pk" PRIMARY KEY("organization_id","member_id"),
	CONSTRAINT "member_activity_windows_version_check" CHECK ("member_activity_windows"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "member_activity_windows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "member_activity_windows_user_id_index" ON "member_activity_windows" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "member_activity_windows_organization_isolation" ON "member_activity_windows" AS PERMISSIVE FOR ALL TO public USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on') WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid or current_setting('app.system_access', true) = 'on');--> statement-breakpoint
ALTER TABLE "member_activity_windows" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;