-- Takes marked assessments (migration 0055 and _post/032) out of a database again, back to the catalogue of 0054 and
-- _post/031. Run it before remove-0054.sql, which refuses while 0055 is applied.
--
-- It refuses, and changes nothing, while anything is there that the application from before 0055 would read wrongly or
-- that is somebody's result: a quiz of a programme, a practice quiz, a question with marks or with several right
-- answers, an attempt or a result on an approved version. It also refuses when a later migration has been applied.
-- What goes for good is the record of approved versions nobody has answered: who approved what, and when.
--
-- First put back the application version from before 0055, or its next deploy applies 0055 again. Then, as the owner of
-- the schema:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f specs/174-ascend-workbook/contracts/remove-0055.sql
--
-- One transaction. Checked on a disposable copy: the catalogue and every row afterwards equal those before 0055, and a
-- later deploy of 0055 works again. tests/behaviour/quiz-versions-schema.test.ts keeps the lists below complete.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  -- The "when" of 0055_quiz_versions in meta/_journal.json.
  IF NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798032342916) THEN
    RAISE EXCEPTION '0055_quiz_versions is not applied here: nothing to remove';
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1798032342916)
     OR EXISTS (SELECT 1 FROM public._post_migrations_applied WHERE filename > '032_quiz_version_guards.sql') THEN
    RAISE EXCEPTION 'a later migration has been applied: remove that one first';
  END IF;
END
$$;

LOCK TABLE public.quiz_attempts, public.quiz_submissions, public.quizzes, public.quiz_questions, public.quiz_versions IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.quizzes WHERE programme_id IS NOT NULL OR practice) THEN
    RAISE EXCEPTION 'there are quizzes of a programme or practice quizzes: remove those first';
  END IF;
  IF EXISTS (SELECT 1 FROM public.quiz_questions WHERE marks <> 1 OR correct_indexes IS NOT NULL) THEN
    RAISE EXCEPTION 'there are questions with marks or several right answers: change those first';
  END IF;
  IF EXISTS (SELECT 1 FROM public.quiz_attempts WHERE version_id IS NOT NULL) OR EXISTS (SELECT 1 FROM public.quiz_submissions WHERE version_id IS NOT NULL) THEN
    RAISE EXCEPTION 'somebody has answered an approved version: stop those quizzes instead, and correct with a new migration';
  END IF;
END
$$;

-- IF EXISTS: one may have been dropped as the emergency step (see _post/032).
DROP TRIGGER IF EXISTS quiz_attempt_version_fixed ON public.quiz_attempts;
DROP TRIGGER IF EXISTS quiz_submission_version_fixed ON public.quiz_submissions;
DROP TRIGGER IF EXISTS quiz_programme_approved ON public.quizzes;
DROP TRIGGER IF EXISTS quiz_question_answers ON public.quiz_questions;

-- Their foreign keys, checks and index go with the columns.
ALTER TABLE public.quiz_attempts DROP COLUMN version_id;
ALTER TABLE public.quiz_submissions DROP COLUMN version_id;
ALTER TABLE public.quiz_questions DROP COLUMN correct_indexes, DROP COLUMN marks;
ALTER TABLE public.quizzes DROP CONSTRAINT quizzes_one_scope;
ALTER TABLE public.quizzes DROP COLUMN programme_id, DROP COLUMN practice;
ALTER TABLE public.quizzes ADD CONSTRAINT quizzes_one_scope CHECK ((subject_id IS NOT NULL AND rtt_subject_id IS NULL) OR (subject_id IS NULL AND rtt_subject_id IS NOT NULL));

-- No CASCADE: anything unexpected that hangs on these stops the removal.
DROP TABLE public.quiz_versions;
DROP FUNCTION public.quiz_version_final(), public.quiz_version_fixed(), public.quiz_programme_approved(), public.quiz_question_answers();

DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798032342916;
DELETE FROM public._post_migrations_applied WHERE filename = '032_quiz_version_guards.sql';
COMMIT;
