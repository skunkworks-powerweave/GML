-- Takes the phone app's one-time opening of SCORM modules (migration 0057) out of a database again, back to the
-- catalogue of 0056 and _post/032. Run it before remove-0056.sql, which refuses while 0057 is applied.
--
-- It refuses, and changes nothing, when a later migration has been applied. What goes for good: the table scorm_launches,
-- which holds only hashes of tickets and window cookies, none older than a day. Open lesson windows on phones end.
-- Saved results (scorm_attempts) stay.
--
-- First put back the application version from before 0057, or its next deploy applies 0057 again. Then, as the owner of
-- the schema:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f specs/174-ascend-workbook/contracts/remove-0057.sql
--
-- One transaction. Checked on a disposable copy: the catalogue and every row afterwards equal those before 0057, and a
-- later deploy of 0057 works again. tests/behaviour/scorm-launches.test.ts keeps the list below complete.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  -- The "when" of 0057_scorm_launches in meta/_journal.json.
  IF NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798046937555) THEN
    RAISE EXCEPTION '0057_scorm_launches is not applied here: nothing to remove';
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1798046937555)
     OR EXISTS (SELECT 1 FROM public._post_migrations_applied WHERE filename > '032_quiz_version_guards.sql') THEN
    RAISE EXCEPTION 'a later migration has been applied: remove that one first';
  END IF;
END
$$;

-- No CASCADE: anything unexpected that hangs on it stops the removal.
DROP TABLE public.scorm_launches;

DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798046937555;
COMMIT;
