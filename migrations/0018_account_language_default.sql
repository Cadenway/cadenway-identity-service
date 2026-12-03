-- Expand only. Changing a column default is a metadata-only change: no existing row is rewritten,
-- so every existing account keeps the language it has (`fr` unless its profile changed it). Both
-- the running version and this one write "language" on every insert, so the default only names,
-- in the structure, the `en` of the `Language` schema of `@cadenway/contracts` 0.61.0.
-- Rollback: an older binary keeps working on this schema; reverting the default needs no data step.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "language" SET DEFAULT 'en';--> statement-breakpoint
SET LOCAL lock_timeout TO DEFAULT;
