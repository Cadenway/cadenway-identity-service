-- Expand only. Three new empty tables with their indexes; no existing table changes. The foreign
-- keys of the handoff tables only take a short lock on "users" to attach, without a scan of it.
-- The running version neither reads nor writes these tables, and an older binary keeps working on
-- this schema after a rollback, the handoff being off (no IDENTITY_DESKTOP_HANDOFF_EPOCH) until
-- every instance advances the revocation generation. None of them is a tenant table: no policy.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
CREATE TABLE "desktop_handoff_approvals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"code_challenge" text NOT NULL,
	"revocation_generation" bigint NOT NULL,
	"epoch" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "desktop_handoff_approvals_epoch_check" CHECK ("desktop_handoff_approvals"."epoch" >= 1),
	CONSTRAINT "desktop_handoff_approvals_code_challenge_check" CHECK ("desktop_handoff_approvals"."code_challenge" ~ '^[A-Za-z0-9_-]{43}$')
);
--> statement-breakpoint
CREATE TABLE "desktop_handoff_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"code_challenge" text NOT NULL,
	"revocation_generation" bigint NOT NULL,
	"epoch" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "desktop_handoff_codes_epoch_check" CHECK ("desktop_handoff_codes"."epoch" >= 1),
	CONSTRAINT "desktop_handoff_codes_code_hash_check" CHECK ("desktop_handoff_codes"."code_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "session_revocation_generations" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_revocation_generations_generation_check" CHECK ("session_revocation_generations"."generation" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "desktop_handoff_approvals" ADD CONSTRAINT "desktop_handoff_approvals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "desktop_handoff_codes" ADD CONSTRAINT "desktop_handoff_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "desktop_handoff_approvals_user_id_idx" ON "desktop_handoff_approvals" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "desktop_handoff_approvals_session_id_idx" ON "desktop_handoff_approvals" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "desktop_handoff_codes_user_id_idx" ON "desktop_handoff_codes" USING btree ("user_id");--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;