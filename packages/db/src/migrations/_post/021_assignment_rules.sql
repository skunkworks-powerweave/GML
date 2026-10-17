-- spec 172 R6 (AS-10): the assignment rules, for every writer.
--
--   a new attempt   only for an open enrolment (active, paused) of the task's
--                   cohort (when it has one), on an active task; numbered one
--                   past the last, and only when there is none yet or the
--                   last was sent back (changes_requested). Approved and
--                   rejected are final.
--   an attempt      keeps its task, participant and number. A draft may be
--                   edited and submitted while the enrolment is open; once
--                   submitted its answer, link and
--                   submission stamp never change, and it moves only to a
--                   decision; a decided attempt never changes. Only a draft
--                   is deleted.
--   its files       are added or removed only while it is a draft.

CREATE OR REPLACE FUNCTION public.assignment_submission_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  a record;
  e record;
  last record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules', MESSAGE = 'a submitted attempt is kept';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT cohort_id, active INTO a FROM public.assignments WHERE id = NEW.assignment_id;
    SELECT cohort_id, status INTO e FROM public.programme_enrolments WHERE id = NEW.enrolment_id;
    IF NOT FOUND OR a.active IS NULL THEN RETURN NEW; END IF; -- the foreign keys report it
    IF NOT a.active OR e.status NOT IN ('active', 'paused') OR (a.cohort_id IS NOT NULL AND a.cohort_id <> e.cohort_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules',
        MESSAGE = 'this task is not open to this participant';
    END IF;
    IF NEW.status NOT IN ('draft', 'submitted') THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules', MESSAGE = 'an attempt starts as a draft or a submission';
    END IF;
    -- Serialise attempts of one participant at one task.
    PERFORM pg_advisory_xact_lock(hashtext(NEW.assignment_id::text || NEW.enrolment_id::text));
    SELECT attempt, status INTO last FROM public.assignment_submissions
     WHERE assignment_id = NEW.assignment_id AND enrolment_id = NEW.enrolment_id ORDER BY attempt DESC LIMIT 1;
    IF NEW.attempt <> coalesce(last.attempt, 0) + 1 OR (last.status IS NOT NULL AND last.status <> 'changes_requested') THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules',
        MESSAGE = 'a new attempt follows one that was sent back';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.assignment_id, NEW.programme_id, NEW.enrolment_id, NEW.attempt) IS DISTINCT FROM (OLD.assignment_id, OLD.programme_id, OLD.enrolment_id, OLD.attempt) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules', MESSAGE = 'an attempt keeps its task, participant and number';
  END IF;
  IF OLD.status = 'draft' THEN
    IF NEW.status NOT IN ('draft', 'submitted') THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules', MESSAGE = 'a draft is submitted before it is decided';
    END IF;
    SELECT status INTO e FROM public.programme_enrolments WHERE id = NEW.enrolment_id;
    IF e.status NOT IN ('active', 'paused') THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules', MESSAGE = 'the enrolment is closed: this draft can no longer change';
    END IF;
  ELSIF (NEW.body, NEW.link_url, NEW.submitted_at, NEW.submitted_by_user_id) IS DISTINCT FROM (OLD.body, OLD.link_url, OLD.submitted_at, OLD.submitted_by_user_id)
     OR OLD.status <> 'submitted' OR NEW.status = 'draft' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_submission_rules', MESSAGE = 'a submitted attempt cannot change';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS assignment_submission_rules ON public.assignment_submissions;
CREATE TRIGGER assignment_submission_rules
  BEFORE INSERT OR UPDATE OR DELETE ON public.assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION public.assignment_submission_rules();

CREATE OR REPLACE FUNCTION public.assignment_file_while_draft() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  st text;
BEGIN
  SELECT status INTO st FROM public.assignment_submissions
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END FOR SHARE;
  IF st IS DISTINCT FROM 'draft' AND st IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_file_while_draft', MESSAGE = 'files change only while the attempt is a draft';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

DROP TRIGGER IF EXISTS assignment_file_while_draft ON public.assignment_submission_files;
CREATE TRIGGER assignment_file_while_draft
  BEFORE INSERT OR UPDATE OR DELETE ON public.assignment_submission_files
  FOR EACH ROW EXECUTE FUNCTION public.assignment_file_while_draft();

REVOKE EXECUTE ON FUNCTION public.assignment_submission_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.assignment_file_while_draft() FROM PUBLIC;

DO $$ BEGIN RAISE NOTICE '[_post/021] assignment rules installed'; END $$;
