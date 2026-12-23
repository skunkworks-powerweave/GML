-- Takes the ASCEND workbook (migration 0053 and _post/030) out of a database again, back to the catalogue of 0052.
--
-- It refuses, and changes nothing, as soon as a participant has any workbook record: progress or an exemption, a
-- note, a saved copy, or an attempt at a workbook task. From then on the way back is a new migration, never this
-- file. It also refuses when a later migration has been applied, and while an active completion rule lists a workbook
-- task: the task would be closed, and nobody could meet the rule any more.
--
-- What it does remove, for good: the workbook's own content -- modules, activities, versions, releases and media
-- rights records. Back the database up first. Tasks that belonged to a release stay, closed (active = false),
-- because the task list still shows them and nobody could answer them there. Uploaded files and videos stay.
--
-- First put back the application version from before 0053, or its next deploy applies 0053 again. Then, as the
-- owner of the schema:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f specs/174-ascend-workbook/contracts/remove-0053.sql
--
-- One transaction. Checked on a disposable copy: the catalogue afterwards equals the one before 0053, and a later
-- deploy of 0053 works again. tests/behaviour/workbook-schema.test.ts keeps the lists below complete.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  -- 1797970808307 is the "when" of 0053_ascend_workbook in meta/_journal.json.
  IF NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1797970808307) THEN
    RAISE EXCEPTION '0053_ascend_workbook is not applied here: nothing to remove';
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1797970808307)
     OR EXISTS (SELECT 1 FROM public._post_migrations_applied WHERE filename > '030_ascend_workbook_guards.sql') THEN
    RAISE EXCEPTION 'a later migration has been applied: remove that one first';
  END IF;
END
$$;

-- Nobody can add a record between the check and the removal. The task comes first, as for every other writer.
LOCK TABLE public.assignments, public.assignment_submissions, public.assignment_submission_files,
  public.programme_enrolments, public.completion_rules, public.workbook_releases, public.workbook_progress, public.workbook_notes,
  public.workbook_saved_copies IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.workbook_progress)
     OR EXISTS (SELECT 1 FROM public.workbook_notes)
     OR EXISTS (SELECT 1 FROM public.workbook_saved_copies)
     OR EXISTS (SELECT 1 FROM public.assignment_submissions s
                 WHERE s.activity_version_id IS NOT NULL OR s.answers IS NOT NULL OR s.submit_key IS NOT NULL OR s.revision <> 0
                    OR EXISTS (SELECT 1 FROM public.workbook_releases r WHERE r.assignment_id = s.assignment_id)) THEN
    RAISE EXCEPTION 'participants have workbook records: the workbook is not removed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.completion_rules c JOIN public.completion_rule_items i ON i.rule_id = c.id
               JOIN public.workbook_releases r ON r.assignment_id = i.assignment_id WHERE c.active) THEN
    RAISE EXCEPTION 'an active completion rule lists a workbook task: turn the rule off first';
  END IF;
END
$$;

-- IF EXISTS: one of them may have been dropped as the emergency step (see _post/030).
DROP TRIGGER IF EXISTS workbook_assignment_agrees ON public.assignments;
DROP TRIGGER IF EXISTS workbook_submission_rules ON public.assignment_submissions;
DROP TRIGGER IF EXISTS workbook_submit_key_used ON public.assignment_submissions;
DROP TRIGGER IF EXISTS workbook_attempt_without_files ON public.assignment_submission_files;
DROP TRIGGER IF EXISTS workbook_enrolment_person_fixed ON public.programme_enrolments;
DROP TRIGGER IF EXISTS workbook_enrolment_kept ON public.programme_enrolments;

UPDATE public.assignments SET active = false, updated_at = now()
 WHERE active AND id IN (SELECT assignment_id FROM public.workbook_releases);

ALTER TABLE public.assignment_submissions
  DROP COLUMN activity_version_id, DROP COLUMN answers, DROP COLUMN revision, DROP COLUMN submit_key;

-- No CASCADE: anything unexpected that hangs on these stops the removal.
DROP TABLE public.workbook_saved_copies, public.workbook_notes, public.workbook_progress, public.workbook_releases,
  public.workbook_version_media, public.learning_media, public.workbook_activity_versions, public.workbook_activities,
  public.workbook_modules;
DROP FUNCTION public.workbook_version_final(), public.workbook_version_media_final(), public.learning_media_rights_final(),
  public.workbook_release_rules(), public.workbook_assignment_agrees(), public.workbook_submission_rules(),
  public.workbook_submit_key_used(), public.workbook_attempt_without_files(), public.workbook_progress_rules(),
  public.workbook_private_rules(), public.workbook_enrolment_rules();

-- The notice kind that _post/030 switched on: the default is the one of _post/014 again.
ALTER TABLE public.system_settings
  ALTER COLUMN notifications_enabled
  SET DEFAULT '["helpdesk.ticket","cycle.assigned","cycle.complete","video.transcoded","meeting.scheduled","meeting.cancelled","pairing.final_submitted","approval"]'::jsonb;
UPDATE public.system_settings SET notifications_enabled = notifications_enabled - 'workbook' WHERE notifications_enabled ? 'workbook';

DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1797970808307;
DELETE FROM public._post_migrations_applied WHERE filename = '030_ascend_workbook_guards.sql';
COMMIT;
