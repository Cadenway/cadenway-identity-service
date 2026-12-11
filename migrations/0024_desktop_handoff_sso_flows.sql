-- Expand only. One new empty table with its indexes; no existing table changes. Its foreign key
-- only takes a short lock on "users" to attach, without a scan of it. The running version neither
-- reads nor writes this table, and an older binary keeps working on this schema after a rollback,
-- its SAML callback finding none of these flows. Not a tenant table: no policy.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "desktop_handoff_sso_flows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"state_hash" text NOT NULL,
	"receipt_hash" text,
	"state" jsonb NOT NULL,
	"code_challenge" text NOT NULL,
	"epoch" integer NOT NULL,
	"attempt_sequence" bigint,
	"expires_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "desktop_handoff_sso_flows_state_hash_check" CHECK ("desktop_handoff_sso_flows"."state_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "desktop_handoff_sso_flows_receipt_hash_check" CHECK ("desktop_handoff_sso_flows"."receipt_hash" is null or "desktop_handoff_sso_flows"."receipt_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "desktop_handoff_sso_flows_code_challenge_check" CHECK ("desktop_handoff_sso_flows"."code_challenge" ~ '^[A-Za-z0-9_-]{43}$'),
	CONSTRAINT "desktop_handoff_sso_flows_epoch_check" CHECK ("desktop_handoff_sso_flows"."epoch" >= 1),
	CONSTRAINT "desktop_handoff_sso_flows_attempt_sequence_check" CHECK ("desktop_handoff_sso_flows"."attempt_sequence" is null or "desktop_handoff_sso_flows"."attempt_sequence" between 1 and 9007199254740991),
	CONSTRAINT "desktop_handoff_sso_flows_version_check" CHECK ("desktop_handoff_sso_flows"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "desktop_handoff_sso_flows" ADD CONSTRAINT "desktop_handoff_sso_flows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "desktop_handoff_sso_flows_state_hash_unique" ON "desktop_handoff_sso_flows" USING btree ("state_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "desktop_handoff_sso_flows_receipt_hash_unique" ON "desktop_handoff_sso_flows" USING btree ("receipt_hash");--> statement-breakpoint
CREATE INDEX "desktop_handoff_sso_flows_user_id_idx" ON "desktop_handoff_sso_flows" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "desktop_handoff_sso_flows_session_id_idx" ON "desktop_handoff_sso_flows" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "desktop_handoff_sso_flows_expires_at_idx" ON "desktop_handoff_sso_flows" USING btree ("expires_at","id");--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
