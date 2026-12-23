-- Guards of marked assessments (migration 0055; spec 174): what must hold whatever code writes the rows. Each rule
-- raises 23514 with the trigger's name as its constraint, as _post/030 does.
--
--   quiz_version_final              an approved version never changes, and is not deleted by itself: it goes with its quiz
--                                   (ON DELETE CASCADE), as the quiz's questions, attempts and results do.
--   quiz_attempt_version_fixed      an attempt and a submission keep the version they were made with. One made before the
--   quiz_submission_version_fixed   quiz had a version has none, and never gets one.
--   quiz_programme_approved         a quiz of a programme is active only with an approved version. No other quiz needs one.
--   quiz_question_answers           several right answers: two or more options of the question, in order, each once, and
--                                   correct_index is the first of them.
--
-- A quiz, question, attempt or submission that uses none of the columns of 0055 does not reach any of these functions:
-- the WHEN of each trigger leaves it out.
--
-- No existing function or trigger is replaced. Emergency: DROP TRIGGER the one that blocks; run this file again by
-- hand (psql -1 -v ON_ERROR_STOP=1 -f) to put it back. Idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS.
-- specs/174-ascend-workbook/contracts/remove-0055.sql takes all of it out again.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.quiz_version_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- In the cascade the quiz is already gone when its versions follow.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.quizzes WHERE id = OLD.quiz_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'quiz_version_final', MESSAGE = 'an approved version of a quiz never changes, and goes only with its quiz';
END
$$;

DROP TRIGGER IF EXISTS quiz_version_final ON public.quiz_versions;
CREATE TRIGGER quiz_version_final
  BEFORE UPDATE OR DELETE ON public.quiz_versions
  FOR EACH ROW EXECUTE FUNCTION public.quiz_version_final();

CREATE OR REPLACE FUNCTION public.quiz_version_fixed() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = TG_NAME, MESSAGE = 'an attempt and its result keep the version of the quiz they were made with';
END
$$;

DROP TRIGGER IF EXISTS quiz_attempt_version_fixed ON public.quiz_attempts;
CREATE TRIGGER quiz_attempt_version_fixed
  BEFORE UPDATE ON public.quiz_attempts
  FOR EACH ROW WHEN (NEW.version_id IS DISTINCT FROM OLD.version_id)
  EXECUTE FUNCTION public.quiz_version_fixed();

DROP TRIGGER IF EXISTS quiz_submission_version_fixed ON public.quiz_submissions;
CREATE TRIGGER quiz_submission_version_fixed
  BEFORE UPDATE ON public.quiz_submissions
  FOR EACH ROW WHEN (NEW.version_id IS DISTINCT FROM OLD.version_id)
  EXECUTE FUNCTION public.quiz_version_fixed();

-- Not raced: a version that is there cannot be taken away while its quiz is.
CREATE OR REPLACE FUNCTION public.quiz_programme_approved() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.quiz_versions WHERE quiz_id = NEW.id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'quiz_programme_approved', MESSAGE = 'a quiz of a programme needs an approved version before it is active';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS quiz_programme_approved ON public.quizzes;
CREATE TRIGGER quiz_programme_approved
  BEFORE INSERT OR UPDATE ON public.quizzes
  FOR EACH ROW WHEN (NEW.active AND NEW.programme_id IS NOT NULL)
  EXECUTE FUNCTION public.quiz_programme_approved();

CREATE OR REPLACE FUNCTION public.quiz_question_answers() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- The comparison also refuses an empty place, an option that is not there, and an array not counted from 1.
  IF cardinality(NEW.correct_indexes) < 2
     OR NEW.correct_index IS DISTINCT FROM NEW.correct_indexes[1]
     OR NEW.correct_indexes IS DISTINCT FROM ARRAY(
       SELECT DISTINCT i FROM unnest(NEW.correct_indexes) AS i WHERE i BETWEEN 0 AND jsonb_array_length(NEW.options) - 1 ORDER BY i
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'quiz_question_answers', MESSAGE = 'several right answers are two or more options of the question, in order, each once, the first of them in correct_index';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS quiz_question_answers ON public.quiz_questions;
CREATE TRIGGER quiz_question_answers
  BEFORE INSERT OR UPDATE ON public.quiz_questions
  FOR EACH ROW WHEN (NEW.correct_indexes IS NOT NULL)
  EXECUTE FUNCTION public.quiz_question_answers();

-- ── nobody but a trigger runs these ─────────────────────────────────────────
REVOKE EXECUTE ON FUNCTION public.quiz_version_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.quiz_version_fixed() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.quiz_programme_approved() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.quiz_question_answers() FROM PUBLIC;
