-- Takes RTT ticks, places and ordinary tasks of the phone app (migration 0056) out of a database again, back to the
-- catalogue of 0055 and _post/032. Run it before remove-0055.sql, which refuses while 0056 is applied.
--
-- It refuses, and changes nothing, when a later migration has been applied. What goes for good: the places in lesson
-- videos (learning_resume), and the sync log's rows of the four new kinds. Ticks (rtt_progress) and tasks
-- (assignment_submissions and their files) stay: the website of before 0056 reads them as they are.
--
-- First put back the application version from before 0056, or its next deploy applies 0056 again. Then, as the owner of
-- the schema:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f specs/174-ascend-workbook/contracts/remove-0056.sql
--
-- One transaction. Checked on a disposable copy: the catalogue and every row afterwards equal those before 0056, and a
-- later deploy of 0056 works again. tests/behaviour/app-work-schema.test.ts keeps the lists below complete.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  -- The "when" of 0056_rtt_and_tasks_on_phone in meta/_journal.json.
  IF NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798040458859) THEN
    RAISE EXCEPTION '0056_rtt_and_tasks_on_phone is not applied here: nothing to remove';
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1798040458859)
     OR EXISTS (SELECT 1 FROM public._post_migrations_applied WHERE filename > '032_quiz_version_guards.sql') THEN
    RAISE EXCEPTION 'a later migration has been applied: remove that one first';
  END IF;
END
$$;

LOCK TABLE public.sync_mutations, public.learning_resume IN ACCESS EXCLUSIVE MODE;

DELETE FROM public.sync_mutations WHERE kind IN ('rttTick', 'rttPlace', 'task', 'taskSubmit');
ALTER TABLE public.sync_mutations DROP CONSTRAINT sync_mutations_enrolment_check;
ALTER TABLE public.sync_mutations ALTER COLUMN enrolment_id SET NOT NULL;
ALTER TABLE public.sync_mutations DROP CONSTRAINT sync_mutations_kind_check;
ALTER TABLE public.sync_mutations ADD CONSTRAINT sync_mutations_kind_check CHECK (kind IN ('answers', 'parts', 'resume', 'note', 'noteDelete', 'copyResolve', 'finish', 'submit'));

-- No CASCADE: anything unexpected that hangs on it stops the removal.
DROP TABLE public.learning_resume;

DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798040458859;
COMMIT;
