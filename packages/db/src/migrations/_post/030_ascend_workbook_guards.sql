-- ASCEND workbook guards (migration 0053; spec 174, plan E1): what must hold whatever code writes the rows.
-- Each rule raises 23514 with the trigger's name as its constraint (as _post/021 does) so the app can say it.
--
--   workbook_version_final          a version starts as a draft; publishing names a person and needs the media
--                                   ids in the definition to equal its media list; a published version never
--                                   changes and is never deleted.
--   workbook_version_media_final    the media list changes only while the version is a draft.
--   learning_media_rights_final     withdrawn rights stay withdrawn; a record keeps its kind and source, or a
--                                   published version would show something else.
--   workbook_release_rules          the version is published; activity, cohort and task never change; the opening
--                                   date is free until it has passed; the way of finishing is fixed, and the
--                                   release kept, once it has opened or is used; a task that already has attempts
--                                   cannot become a workbook task.
--   workbook_assignment_agrees      a release and its task say the same at commit: cohort, programme, review
--                                   (approve only), due date, open or closed. The task grid and the CSV import
--                                   cannot change one side alone. Title, instructions and "required for
--                                   completion" are free.
--   workbook_submission_rules       an ordinary task leaves the four workbook columns empty. A workbook task is
--                                   one a release owns: a draft on a published version of the activity, one
--                                   revision per change, no body or link, only while the release is open;
--                                   submitted with answers and a submit_key; then those four are frozen.
--   workbook_submit_key_used        a draft never keeps a submit_key past its transaction. So "a draft with a
--                                   key" means "being submitted by the one path, in this transaction".
--   workbook_attempt_without_files  no file on a workbook attempt, unless its version asks for one (a block of type
--                                   "upload"). The four columns above are not touched by a file.
--   workbook_progress_rules         released to her cohort, open, enrolment open, one revision per change; parts
--                                   only grow; done only where nothing is submitted, and once done it stays done.
--                                   An exemption needs a person and a reason, and may come before the opening or
--                                   after the end, but not for a withdrawn enrolment. A started row is not deleted.
--   workbook_private_rules          notes and saved copies are written only by the login of the enrolment's own
--                                   participant and are never moved. A new note needs an open release. Emptying
--                                   one is always allowed.
--   workbook_enrolment_person_fixed an enrolment with progress, notes or copies is not handed to someone else,
--   workbook_enrolment_kept         and not deleted. One text for all three, so it does not tell an administrator
--                                   that private notes exist.
--
-- Private text stays out of errors: a failed NOT NULL or CHECK prints the row in its detail, so on the three
-- tables that hold her words the rule here speaks first, under the CHECK's own name. A unique or foreign key prints
-- ids only. What no trigger can stop is a value that is not valid JSON (22P02, 22P05), refused before the row
-- exists: the application passes no database error on (lib/workbook/errors.ts).
--
-- No existing function or trigger is replaced. On assignments, assignment_submissions,
-- assignment_submission_files and programme_enrolments each rule is a trigger of its own that runs after the
-- existing ones (BEFORE triggers run in name order: assignment_... and programme_... before workbook_...) and
-- leaves at once for a row that has nothing to do with the workbook.
--
-- Emergency: if one of them wrongly blocks ordinary work, DROP TRIGGER that one, and the old behaviour is back.
-- No later deploy restores it, because the _post ledger already lists this file. When the cause is gone, run this
-- file again by hand, in one transaction (psql -1 -v ON_ERROR_STOP=1 -f): it is idempotent and puts every trigger
-- back.
--
-- Not here, because the application decides it: whose session it is, consent, the content of a definition or an
-- answer, whether an exemption is for oneself, whether archived content is released again, and which version a
-- first start is on: the one the release pins, or an older one it pinned before (a phone may have started offline).
-- The application checks access again once it holds its locks: an enrolment without records can still be handed to
-- someone else while a first draft waits for it.
--
-- Locks. A rule reads the rows it depends on FOR SHARE, so a stop, a withdrawal or a new policy (an UPDATE of
-- that row) and the write that depends on it wait for each other, and the second one sees the first. The order,
-- for every writer:
--
--   the task (assignments) -> the attempt -> an existing progress, note or copy -> the enrolment -> the advisory
--   lock of _post/022 -> the release -> a new progress, note or copy
--
-- An existing row comes before the enrolment because a plain UPDATE takes its own row first and asks for the
-- enrolment and the release in its trigger. So whoever changes an enrolment or a release, or locks one FOR UPDATE,
-- does not write existing progress, notes or copies in the same transaction, or locks those first.
--
--   new attempt     _post/022 takes the task, the enrolment and the advisory lock; then the release here.
--   attempt change  the attempt (the UPDATE itself), the enrolment, the release. _post/022 reads the enrolment
--                   without a lock on this path, so the lock here is what settles submit against withdraw.
--   progress        the row (the UPDATE itself), the enrolment, the release; and, only when the version moves,
--                   her attempts. An application step that moves both locks the attempt first.
--   note, copy      the row (when it exists), the enrolment and, for a new one, the release (a copy: if there is
--                   one, so that a release is not deleted under it).
--   new release     its task. Application code that changes both (stop, due date, review) updates the task first,
--                   then the release: the other order can meet a new attempt and deadlock (40P01, nothing lost).
--   media list      the version. Publishing is an UPDATE of that row.
--
-- Submitted and decided attempts take no lock here, so the approvals queue (its own row, then the attempt)
-- cannot meet one. Known limit: completion (_post/025) skips an enrolment another writer holds, so a completion
-- reached in the same instant as an autosave is recorded by the nightly sweep instead.
--
-- Times are compared with now(). Expand-only and idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS. While no
-- participant has work, specs/174-ascend-workbook/contracts/remove-0053.sql takes all of it out again.
SET LOCAL lock_timeout = '5s';

-- ── content ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.workbook_version_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.published_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_version_final', MESSAGE = 'a version starts as a draft';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.published_at IS NOT NULL THEN
    -- The one change: ON DELETE SET NULL, when the publisher's login has been removed.
    IF TG_OP = 'UPDATE' AND NEW.published_by_user_id IS NULL
       AND to_jsonb(NEW) - 'published_by_user_id' = to_jsonb(OLD) - 'published_by_user_id'
       AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = OLD.published_by_user_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_version_final', MESSAGE = 'a published version never changes; make a new version';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.published_at IS NOT NULL THEN
    IF NEW.published_by_user_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_version_final', MESSAGE = 'a version is published by a person';
    END IF;
    -- "mediaId" is a reserved key: at any depth its value is a learning_media id.
    IF EXISTS (
         WITH named AS (SELECT DISTINCT v #>> '{}' AS id FROM jsonb_path_query(NEW.definition, 'strict $.**.mediaId') v),
              listed AS (SELECT media_id::text AS id FROM public.workbook_version_media WHERE version_id = NEW.id)
         (TABLE named EXCEPT TABLE listed) UNION ALL (TABLE listed EXCEPT TABLE named)) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_version_final', MESSAGE = 'the media in the definition and the version''s media list differ';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS workbook_version_final ON public.workbook_activity_versions;
CREATE TRIGGER workbook_version_final
  BEFORE INSERT OR UPDATE OR DELETE ON public.workbook_activity_versions
  FOR EACH ROW EXECUTE FUNCTION public.workbook_version_final();

CREATE OR REPLACE FUNCTION public.workbook_version_media_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  published timestamptz;
BEGIN
  FOR published IN
    SELECT published_at FROM public.workbook_activity_versions
     WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.version_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.version_id END)
     ORDER BY id FOR SHARE
  LOOP
    IF published IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_version_media_final', MESSAGE = 'the media list of a published version never changes';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

DROP TRIGGER IF EXISTS workbook_version_media_final ON public.workbook_version_media;
CREATE TRIGGER workbook_version_media_final
  BEFORE INSERT OR UPDATE OR DELETE ON public.workbook_version_media
  FOR EACH ROW EXECUTE FUNCTION public.workbook_version_media_final();

CREATE OR REPLACE FUNCTION public.learning_media_rights_final() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.rights_status = 'withdrawn' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'learning_media_rights_final', MESSAGE = 'withdrawn rights stay withdrawn; to use the video or file again it needs a new upload';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF (NEW.kind, NEW.video_submission_id, NEW.file_id) IS DISTINCT FROM (OLD.kind, OLD.video_submission_id, OLD.file_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'learning_media_rights_final', MESSAGE = 'a rights record keeps its kind and its source';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS learning_media_rights_final ON public.learning_media;
CREATE TRIGGER learning_media_rights_final
  BEFORE UPDATE OR DELETE ON public.learning_media
  FOR EACH ROW EXECUTE FUNCTION public.learning_media_rights_final();

-- ── releases ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.workbook_release_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.programme_id, NEW.activity_id, NEW.cohort_id, NEW.assignment_id)
     IS DISTINCT FROM (OLD.id, OLD.programme_id, OLD.activity_id, OLD.cohort_id, OLD.assignment_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_release_rules', MESSAGE = 'a release keeps its activity, cohort and task';
  END IF;
  -- Otherwise it would hide what people have started, and reopen what opening settles below.
  IF TG_OP = 'UPDATE' AND OLD.opens_at <= now() AND NEW.opens_at > now() THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_release_rules', MESSAGE = 'an activity that has opened is stopped, not opened later';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.version_id IS DISTINCT FROM OLD.version_id
     AND NOT EXISTS (SELECT 1 FROM public.workbook_activity_versions WHERE id = NEW.version_id AND published_at IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_release_rules', MESSAGE = 'a release uses a published version';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.assignment_id IS NOT NULL THEN
      -- Held until commit: an attempt share-locks its task (_post/022), and workbook_assignment_agrees reads it.
      PERFORM 1 FROM public.assignments WHERE id = NEW.assignment_id FOR NO KEY UPDATE;
      IF EXISTS (SELECT 1 FROM public.assignment_submissions WHERE assignment_id = NEW.assignment_id) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_release_rules', MESSAGE = 'a task that already has attempts cannot become a workbook task';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Whoever writes work reads the release FOR SHARE, and this row is locked by now: what is not seen here comes after.
  IF (TG_OP = 'DELETE' OR NEW.done_policy <> OLD.done_policy)
     AND (OLD.opens_at <= now()
       OR EXISTS (SELECT 1 FROM public.assignment_submissions WHERE assignment_id = OLD.assignment_id)
       -- An exemption is not work, but it needs the release it was given for.
       OR EXISTS (SELECT 1 FROM public.workbook_progress p JOIN public.programme_enrolments e ON e.id = p.enrolment_id
                   WHERE p.activity_id = OLD.activity_id AND e.cohort_id = OLD.cohort_id AND (p.started_at IS NOT NULL OR TG_OP = 'DELETE'))
       OR EXISTS (SELECT 1 FROM public.workbook_notes n JOIN public.programme_enrolments e ON e.id = n.enrolment_id
                   WHERE n.activity_id = OLD.activity_id AND e.cohort_id = OLD.cohort_id)
       OR EXISTS (SELECT 1 FROM public.workbook_saved_copies s JOIN public.programme_enrolments e ON e.id = s.enrolment_id
                   WHERE s.activity_id = OLD.activity_id AND e.cohort_id = OLD.cohort_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_release_rules',
      MESSAGE = CASE WHEN TG_OP = 'DELETE' THEN 'a release that has opened or is in use is stopped, not deleted'
                     ELSE 'the way of finishing is fixed once the activity has opened or someone has started' END;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

DROP TRIGGER IF EXISTS workbook_release_rules ON public.workbook_releases;
CREATE TRIGGER workbook_release_rules
  BEFORE INSERT OR UPDATE OR DELETE ON public.workbook_releases
  FOR EACH ROW EXECUTE FUNCTION public.workbook_release_rules();

-- Deferred: the two rows change in two statements of one transaction.
CREATE OR REPLACE FUNCTION public.workbook_assignment_agrees() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM public.workbook_releases r JOIN public.assignments a ON a.id = r.assignment_id
        WHERE (r.assignment_id = NEW.id OR r.id = NEW.id) -- NEW is the task or the release
          AND (a.cohort_id, a.programme_id, a.requires_review, a.due_on, a.active)
              IS DISTINCT FROM (r.cohort_id, r.programme_id, r.done_policy = 'approve', r.due_on, r.stopped_at IS NULL)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_assignment_agrees',
      MESSAGE = 'this task belongs to a workbook release: change its cohort, review, due date and closing in the workbook';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS workbook_assignment_agrees ON public.assignments;
CREATE CONSTRAINT TRIGGER workbook_assignment_agrees
  AFTER UPDATE ON public.assignments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN ((OLD.cohort_id, OLD.programme_id, OLD.requires_review, OLD.due_on, OLD.active) IS DISTINCT FROM (NEW.cohort_id, NEW.programme_id, NEW.requires_review, NEW.due_on, NEW.active))
  EXECUTE FUNCTION public.workbook_assignment_agrees();

DROP TRIGGER IF EXISTS workbook_assignment_agrees ON public.workbook_releases;
CREATE CONSTRAINT TRIGGER workbook_assignment_agrees
  AFTER INSERT OR UPDATE ON public.workbook_releases
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.workbook_assignment_agrees();

-- ── attempts ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.workbook_submission_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  r record;
  enrolment_status text;
  broken text;
BEGIN
  -- Before anything else, for a row with answers: what its NOT NULLs and CHECKs would refuse with her text in the detail.
  IF NEW.answers IS NOT NULL THEN
    broken := CASE
      WHEN num_nulls(NEW.id, NEW.assignment_id, NEW.programme_id, NEW.enrolment_id, NEW.attempt, NEW.status, NEW.created_at, NEW.updated_at) > 0 THEN 'workbook_submission_rules'
      WHEN NEW.attempt NOT BETWEEN 1 AND 50 THEN 'assignment_submissions_attempt_check'
      WHEN NEW.status NOT IN ('draft', 'submitted', 'approved', 'changes_requested', 'rejected') THEN 'assignment_submissions_status_check'
      WHEN (NEW.status = 'draft') <> (NEW.submitted_at IS NULL) THEN 'assignment_submissions_submitted_check'
      WHEN (NEW.status IN ('approved', 'changes_requested', 'rejected')) <> (NEW.decided_at IS NOT NULL) THEN 'assignment_submissions_decided_check'
    END;
    IF broken IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = broken, MESSAGE = 'an attempt needs its task, enrolment, number, state and the dates of that state';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status <> 'draft' THEN
    IF (NEW.activity_version_id, NEW.answers, NEW.revision, NEW.submit_key) IS DISTINCT FROM (OLD.activity_version_id, OLD.answers, OLD.revision, OLD.submit_key) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'submitted answers never change';
    END IF;
    RETURN NEW;
  END IF;
  -- Whether a release owns the task is settled before its first attempt (workbook_release_rules).
  IF NOT EXISTS (SELECT 1 FROM public.workbook_releases WHERE assignment_id = NEW.assignment_id) THEN
    IF num_nonnulls(NEW.activity_version_id, NEW.answers, NEW.submit_key) > 0 OR NEW.revision IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'an ordinary task takes no workbook answers';
    END IF;
    RETURN NEW;
  END IF;

  SELECT status INTO enrolment_status FROM public.programme_enrolments WHERE id = NEW.enrolment_id FOR SHARE;
  IF enrolment_status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'the enrolment is closed: this draft can no longer change';
  END IF;
  SELECT activity_id, opens_at, stopped_at INTO r FROM public.workbook_releases WHERE assignment_id = NEW.assignment_id FOR SHARE;
  IF r.opens_at > now() OR r.stopped_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'this activity is not open';
  END IF;

  -- Not necessarily the version the release pins now: someone who has started keeps hers.
  IF NOT EXISTS (SELECT 1 FROM public.workbook_activity_versions
                  WHERE id = NEW.activity_version_id AND activity_id = r.activity_id AND published_at IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'a workbook attempt answers a published version of its activity';
  END IF;
  IF coalesce(NEW.body, '') <> '' OR coalesce(NEW.link_url, '') <> '' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'a workbook attempt has answers, not a body or a link';
  END IF;
  -- Here and not a CHECK: a failed CHECK puts her text in the error detail.
  IF jsonb_typeof(NEW.answers) <> 'object' OR octet_length(NEW.answers::text) > 1048576 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'answers are one object of at most 1 MB';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.submit_key IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'a workbook attempt starts as a draft without a key';
    END IF;
    IF NEW.revision IS NULL OR NEW.revision NOT IN (0, 1) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'a new attempt starts at revision 0 or 1';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.revision IS DISTINCT FROM OLD.revision + 1 AND (NEW.status <> 'submitted' OR NEW.revision IS DISTINCT FROM OLD.revision) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'each change of a draft is one revision on from the last';
  END IF;
  IF NEW.status = 'submitted' AND (NEW.submit_key IS NULL OR NEW.answers IS NULL OR NEW.answers = '{}'::jsonb) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submission_rules', MESSAGE = 'a workbook attempt is submitted with its answers and a submit key';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS workbook_submission_rules ON public.assignment_submissions;
CREATE TRIGGER workbook_submission_rules
  BEFORE INSERT OR UPDATE ON public.assignment_submissions
  FOR EACH ROW EXECUTE FUNCTION public.workbook_submission_rules();

CREATE OR REPLACE FUNCTION public.workbook_submit_key_used() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- As the row is now, at the end of the transaction.
  IF EXISTS (SELECT 1 FROM public.assignment_submissions WHERE id = NEW.id AND status = 'draft' AND submit_key IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_submit_key_used', MESSAGE = 'a submit key is used in the transaction that sets it';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS workbook_submit_key_used ON public.assignment_submissions;
CREATE CONSTRAINT TRIGGER workbook_submit_key_used
  AFTER INSERT OR UPDATE ON public.assignment_submissions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status = 'draft' AND NEW.submit_key IS NOT NULL)
  EXECUTE FUNCTION public.workbook_submit_key_used();

CREATE OR REPLACE FUNCTION public.workbook_attempt_without_files() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.assignment_submissions s
               JOIN public.workbook_releases r ON r.assignment_id = s.assignment_id
               LEFT JOIN public.workbook_activity_versions v ON v.id = s.activity_version_id
              WHERE s.id = NEW.submission_id
                AND NOT coalesce(jsonb_path_exists(v.definition, '$.parts[*].blocks[*] ? (@.type == "upload")'), false)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_attempt_without_files', MESSAGE = 'this workbook activity takes no files';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS workbook_attempt_without_files ON public.assignment_submission_files;
CREATE TRIGGER workbook_attempt_without_files
  BEFORE INSERT OR UPDATE ON public.assignment_submission_files
  FOR EACH ROW EXECUTE FUNCTION public.workbook_attempt_without_files();

-- ── progress ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.workbook_progress_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  e record;
  r record;
  attempt_status text;
  exempting boolean;
  only_exempting boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.started_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'a started activity is kept';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- ON DELETE SET NULL, when the login of the administrator who exempted her has been removed.
    IF NEW.exempt_by_user_id IS NULL AND OLD.exempt_by_user_id IS NOT NULL
       AND to_jsonb(NEW) - 'exempt_by_user_id' = to_jsonb(OLD) - 'exempt_by_user_id'
       AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = OLD.exempt_by_user_id) THEN
      RETURN NEW;
    END IF;
    IF (NEW.id, NEW.programme_id, NEW.enrolment_id, NEW.activity_id) IS DISTINCT FROM (OLD.id, OLD.programme_id, OLD.enrolment_id, OLD.activity_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'a progress record keeps its enrolment and activity';
    END IF;
    IF NOT NEW.parts @> OLD.parts THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'finished parts only grow';
    END IF;
    IF OLD.started_at IS NOT NULL AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'the start is recorded once';
    END IF;
    IF OLD.done_at IS NOT NULL AND NEW.done_at IS DISTINCT FROM OLD.done_at THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'an activity is confirmed once';
    END IF;
  END IF;
  IF NEW.revision IS DISTINCT FROM (CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.revision + 1 END) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'progress starts at revision 1 and each change is one revision on from the last';
  END IF;

  exempting := (NEW.exempt_at, NEW.exempt_by_user_id, NEW.exempt_reason) IS DISTINCT FROM (OLD.exempt_at, OLD.exempt_by_user_id, OLD.exempt_reason);
  IF exempting AND NEW.exempt_at IS NOT NULL AND (NEW.exempt_by_user_id IS NULL OR coalesce(NEW.exempt_reason, '') !~ '\S') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'an exemption needs a person and a reason';
  END IF;
  -- A row without a start holds nothing but its exemption (workbook_progress_start_check).
  only_exempting := exempting AND CASE WHEN TG_OP = 'INSERT' THEN NEW.started_at IS NULL
    ELSE to_jsonb(NEW) - '{exempt_at,exempt_by_user_id,exempt_reason,revision,updated_at}'::text[]
       = to_jsonb(OLD) - '{exempt_at,exempt_by_user_id,exempt_reason,revision,updated_at}'::text[] END;

  SELECT cohort_id, status INTO e FROM public.programme_enrolments WHERE id = NEW.enrolment_id FOR SHARE;
  IF NOT FOUND THEN RETURN NEW; END IF; -- the foreign key reports it
  SELECT opens_at, stopped_at, done_policy, assignment_id INTO r
    FROM public.workbook_releases WHERE activity_id = NEW.activity_id AND cohort_id = e.cohort_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'this activity is not released to the cohort of the enrolment';
  END IF;
  IF e.status = 'withdrawn' OR (e.status NOT IN ('active', 'paused') AND NOT only_exempting) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'the enrolment is closed';
  END IF;
  IF only_exempting THEN RETURN NEW; END IF;

  IF r.opens_at > now() OR r.stopped_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'this activity is not open';
  END IF;
  IF NEW.done_at IS NOT NULL AND NEW.done_at IS DISTINCT FROM OLD.done_at AND r.done_policy <> 'confirm' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'an activity with a submission is finished by the submission';
  END IF;
  IF NEW.version_id IS DISTINCT FROM OLD.version_id THEN
    IF NEW.version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.workbook_activity_versions WHERE id = NEW.version_id AND published_at IS NOT NULL) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'progress is on a published version';
    END IF;
    IF OLD.version_id IS NOT NULL THEN
      IF NEW.done_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'a finished activity keeps its version';
      END IF;
      -- Every attempt is locked before its status is read, so a submission being made now is waited for and seen.
      FOR attempt_status IN
        SELECT status FROM public.assignment_submissions WHERE assignment_id = r.assignment_id AND enrolment_id = NEW.enrolment_id ORDER BY attempt FOR SHARE
      LOOP
        IF attempt_status NOT IN ('draft', 'changes_requested') THEN
          RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_progress_rules', MESSAGE = 'a submitted activity keeps its version';
        END IF;
      END LOOP;
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS workbook_progress_rules ON public.workbook_progress;
CREATE TRIGGER workbook_progress_rules
  BEFORE INSERT OR UPDATE OR DELETE ON public.workbook_progress
  FOR EACH ROW EXECUTE FUNCTION public.workbook_progress_rules();

-- ── private notes and saved copies ──────────────────────────────────────────
-- The messages never repeat her text. The sizes are here and not a CHECK, and what the tables' own NOT NULLs and
-- CHECKs refuse is refused here first, because a failed one prints the row.
CREATE OR REPLACE FUNCTION public.workbook_private_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  e record;
  r record;
BEGIN
  IF num_nulls(NEW.id, NEW.user_id, NEW.programme_id, NEW.enrolment_id, NEW.activity_id, NEW.version_id, NEW.created_at, NEW.updated_at) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'private text needs its author, enrolment, activity, version and dates';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.user_id, NEW.programme_id, NEW.enrolment_id, NEW.activity_id, NEW.version_id, NEW.block_id)
     IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.programme_id, OLD.enrolment_id, OLD.activity_id, OLD.version_id, OLD.block_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'private text keeps its author, enrolment, activity, version and question';
  END IF;

  -- One function on two tables: a branch reads only columns its own table has.
  IF TG_TABLE_NAME = 'workbook_notes' THEN
    IF num_nulls(NEW.block_id, NEW.body) > 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'a note needs its question and a text';
    END IF;
    IF NEW.revision IS DISTINCT FROM (CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE OLD.revision + 1 END) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'a note starts at revision 1 and each change is one revision on from the last';
    END IF;
    IF char_length(NEW.body) > 20000 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'a note is at most 20000 characters long';
    END IF;
    IF NEW.deleted_at IS NOT NULL AND NEW.body <> '' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'a deleted note keeps no text';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF; -- always hers to empty
  ELSE
    IF (NEW.kind = 'answers' OR NEW.kind = 'note' AND NEW.block_id IS NOT NULL) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_saved_copies_kind_check', MESSAGE = 'a saved copy is of answers, or of a note and its question';
    END IF;
    IF (NEW.reason IN ('note_conflict', 'draft_conflict', 'second_submission', 'hidden_answer', 'version_move')) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_saved_copies_reason_check', MESSAGE = 'a saved copy has one of the known reasons';
    END IF;
    IF (jsonb_typeof(NEW.payload) = 'object' AND octet_length(NEW.payload::text) <= 1048576) IS NOT TRUE THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'a saved copy is one object of at most 1 MB';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      IF (NEW.kind, NEW.reason) IS DISTINCT FROM (OLD.kind, OLD.reason) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'a saved copy keeps its kind and reason';
      END IF;
      IF NEW.payload IN (OLD.payload, '{}'::jsonb) THEN RETURN NEW; END IF; -- resolved or emptied
    END IF;
  END IF;

  SELECT p.user_id, e1.status, e1.cohort_id INTO e
    FROM public.programme_enrolments e1 LEFT JOIN public.ascend_participants p ON p.id = e1.ascend_participant_id
   WHERE e1.id = NEW.enrolment_id FOR SHARE OF e1;
  IF NOT FOUND THEN RETURN NEW; END IF; -- the foreign key reports it
  IF e.user_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'private text is written by the participant''s own login';
  END IF;
  IF e.status = 'withdrawn' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'the enrolment is closed';
  END IF;
  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.workbook_activity_versions WHERE id = NEW.version_id AND published_at IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'private text belongs to a published version';
  END IF;
  SELECT opens_at, stopped_at INTO r FROM public.workbook_releases WHERE activity_id = NEW.activity_id AND cohort_id = e.cohort_id FOR SHARE;
  -- A copy only locks it: work that lost a conflict on a closed activity must still be kept.
  IF TG_TABLE_NAME = 'workbook_notes' AND (NOT FOUND OR r.opens_at > now() OR r.stopped_at IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_private_rules', MESSAGE = 'this activity is not open';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS workbook_private_rules ON public.workbook_notes;
CREATE TRIGGER workbook_private_rules
  BEFORE INSERT OR UPDATE ON public.workbook_notes
  FOR EACH ROW EXECUTE FUNCTION public.workbook_private_rules();

DROP TRIGGER IF EXISTS workbook_private_rules ON public.workbook_saved_copies;
CREATE TRIGGER workbook_private_rules
  BEFORE INSERT OR UPDATE ON public.workbook_saved_copies
  FOR EACH ROW EXECUTE FUNCTION public.workbook_private_rules();

-- ── enrolments ──────────────────────────────────────────────────────────────
-- One rule, two triggers, each refusing under its own name. Beside programme_enrolment_person_fixed (_post/022), which
-- knows attendance, attempts and phases. Progress, notes and copies share-lock the enrolment when they are written, so
-- a change that races one waits and then sees it. Their foreign keys would refuse a delete too, but name the table.
CREATE OR REPLACE FUNCTION public.workbook_enrolment_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.workbook_progress WHERE enrolment_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.workbook_notes WHERE enrolment_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.workbook_saved_copies WHERE enrolment_id = OLD.id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = TG_NAME,
      MESSAGE = CASE WHEN TG_OP = 'DELETE' THEN 'this enrolment already has workbook records and is kept; withdraw it instead'
                     ELSE 'this enrolment already has workbook records; enrol the other person separately' END;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

DROP TRIGGER IF EXISTS workbook_enrolment_person_fixed ON public.programme_enrolments;
CREATE TRIGGER workbook_enrolment_person_fixed
  BEFORE UPDATE OF teacher_id, ascend_participant_id ON public.programme_enrolments
  FOR EACH ROW WHEN (OLD.teacher_id IS DISTINCT FROM NEW.teacher_id OR OLD.ascend_participant_id IS DISTINCT FROM NEW.ascend_participant_id)
  EXECUTE FUNCTION public.workbook_enrolment_rules();

DROP TRIGGER IF EXISTS workbook_enrolment_kept ON public.programme_enrolments;
CREATE TRIGGER workbook_enrolment_kept
  BEFORE DELETE ON public.programme_enrolments
  FOR EACH ROW EXECUTE FUNCTION public.workbook_enrolment_rules();

-- The notice "your workbook changed" has a kind of its own. As in 014: the inbox shows only the kinds in this list, so
-- a new one is appended, and an administrator who switched every kind off keeps it that way. The default is set here
-- too, because on a fresh database 014 runs after 0053. This is the one existing row the workbook changes.
ALTER TABLE public.system_settings
  ALTER COLUMN notifications_enabled
  SET DEFAULT '["helpdesk.ticket","cycle.assigned","cycle.complete","video.transcoded","meeting.scheduled","meeting.cancelled","pairing.final_submitted","approval","workbook"]'::jsonb;
UPDATE public.system_settings
   SET notifications_enabled = notifications_enabled || '["workbook"]'::jsonb
 WHERE jsonb_typeof(notifications_enabled) = 'array'
   AND NOT (notifications_enabled ? 'workbook')
   AND jsonb_array_length(notifications_enabled) > 0;

REVOKE EXECUTE ON FUNCTION public.workbook_version_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_version_media_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.learning_media_rights_final() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_release_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_assignment_agrees() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_submission_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_submit_key_used() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_attempt_without_files() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_progress_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_private_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_enrolment_rules() FROM PUBLIC;

DO $$ BEGIN RAISE NOTICE '[_post/030] ASCEND workbook guards installed'; END $$;
