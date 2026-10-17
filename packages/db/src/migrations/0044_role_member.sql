-- spec 172 (F1-06): `member`, the least-privilege base role for people whose
-- capabilities come only from programme assignments (trainers, observers of
-- training, volunteers, ASCEND participants). It grants nothing by itself.
--
-- ALONE IN ITS FILE, and never used as a literal in numbered SQL: every pending
-- numbered migration runs in ONE transaction, and Postgres refuses a new enum
-- value inside the transaction that added it (tests/governance/test_182).
-- Inert until the app recognises it: auth() fails closed on a role outside
-- packages/shared ROLES, so a `member` login cannot sign in before R2.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TYPE "public"."role" ADD VALUE IF NOT EXISTS 'member' BEFORE 'teacher';
