-- Guards of the ASCEND username, one-time code and staff review (migration 0058; spec 175): what must hold whatever code
-- writes the rows. Each rule raises 23514 with the trigger's name as its constraint, as _post/030 does.
--
--   ascend_access_id_kept       a username never changes and its participant is never deleted, so it is never given again
--   ascend_login_fixed          once somebody has worked in ASCEND or has a photo, the participant keeps that login: every
--                               text and picture stays with its owner. Before that, a change of login ends the living code
--                               of the old one, and waits up to two minutes for a code that is being used
--   ascend_sign_in_code_rules   a code is for the participant's own login and comes from somebody who may give it; what
--                               it is never changes; an ended code stays ended; a used or uncertain one is kept, because
--                               it is the proof that the first activation is over
--   ascend_code_ends            an open code ends when its login gets another role, is switched off, on or deleted, when
--                               whoever gave it may no longer give it, when the participant is switched off, or when they
--                               are in no cohort any more. It refuses nothing
--   workbook_review_rules       a review is about a submission that was handed in, an acknowledgement about a completion;
--                               nobody reviews their own work; a review is written once and kept
--
-- No existing function or trigger is replaced. Emergency: DROP TRIGGER the one that blocks; run this file again by
-- hand (psql -1 -v ON_ERROR_STOP=1 -f) to put it back. Idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS.
-- specs/175-ascend-cycle1/contracts/remove-0058.sql takes all of it out again.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.ascend_access_id_kept() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_access_id_kept',
    MESSAGE = CASE WHEN TG_OP = 'DELETE' THEN 'a participant with a username is kept; switch the participant off instead' ELSE 'a username never changes' END;
END
$$;

DROP TRIGGER IF EXISTS ascend_access_id_kept ON public.ascend_participants;
CREATE TRIGGER ascend_access_id_kept
  BEFORE UPDATE OF access_id ON public.ascend_participants
  FOR EACH ROW WHEN (OLD.access_id IS NOT NULL AND NEW.access_id IS DISTINCT FROM OLD.access_id)
  EXECUTE FUNCTION public.ascend_access_id_kept();
DROP TRIGGER IF EXISTS ascend_access_id_kept_delete ON public.ascend_participants;
CREATE TRIGGER ascend_access_id_kept_delete
  BEFORE DELETE ON public.ascend_participants
  FOR EACH ROW WHEN (OLD.access_id IS NOT NULL)
  EXECUTE FUNCTION public.ascend_access_id_kept();

CREATE OR REPLACE FUNCTION public.ascend_login_fixed() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Whoever writes work share-locks the enrolment first (_post/030), so a text in the making is seen here.
  PERFORM 1 FROM public.programme_enrolments WHERE ascend_participant_id = OLD.id ORDER BY id FOR UPDATE;
  IF EXISTS (
       SELECT 1 FROM public.programme_enrolments e
        WHERE e.ascend_participant_id = OLD.id
          AND (EXISTS (SELECT 1 FROM public.workbook_progress p WHERE p.enrolment_id = e.id AND p.started_at IS NOT NULL)
            OR EXISTS (SELECT 1 FROM public.workbook_notes n WHERE n.enrolment_id = e.id)
            OR EXISTS (SELECT 1 FROM public.workbook_saved_copies c WHERE c.enrolment_id = e.id)
            OR EXISTS (SELECT 1 FROM public.assignment_submissions s WHERE s.enrolment_id = e.id)
            OR EXISTS (SELECT 1 FROM public.ascend_survey_responses r WHERE r.enrolment_id = e.id)))
     OR EXISTS (SELECT 1 FROM public.ascend_consent_submissions c WHERE c.participant_id = OLD.id)
     OR OLD.photo_file_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_login_fixed',
      MESSAGE = 'this participant has already worked with this login and keeps it';
  END IF;
  -- A request that has held a code for two minutes has died, and it may have set a password (lib/ascend/sign-in-codes.ts).
  UPDATE public.ascend_sign_in_codes SET uncertain_at = now()
   WHERE participant_id = OLD.id AND reserved_at < now() - interval '2 minutes' AND num_nonnulls(used_at, uncertain_at, cancelled_at) = 0;
  IF EXISTS (SELECT 1 FROM public.ascend_sign_in_codes c WHERE c.participant_id = OLD.id AND c.reserved_at IS NOT NULL
              AND num_nonnulls(c.used_at, c.uncertain_at, c.cancelled_at) = 0) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_login_fixed', MESSAGE = 'the one-time code of this participant is being used right now';
  END IF;
  UPDATE public.ascend_sign_in_codes SET cancelled_at = now()
   WHERE participant_id = OLD.id AND num_nonnulls(used_at, uncertain_at, cancelled_at) = 0;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS ascend_login_fixed ON public.ascend_participants;
CREATE TRIGGER ascend_login_fixed
  BEFORE UPDATE OF user_id ON public.ascend_participants
  FOR EACH ROW WHEN (OLD.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id)
  EXECUTE FUNCTION public.ascend_login_fixed();

CREATE OR REPLACE FUNCTION public.ascend_sign_in_code_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  p record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Held by a request: used, uncertain, in use, or the request died and nobody knows whether it set a password.
    IF OLD.reserved_at IS NOT NULL OR (OLD.cancelled_at IS NULL AND OLD.expires_at > now()) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'a used, uncertain or living code is kept';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT user_id, access_id INTO p FROM public.ascend_participants WHERE id = NEW.participant_id FOR SHARE;
    IF NOT FOUND THEN RETURN NEW; END IF; -- the foreign key reports it
    IF p.user_id IS DISTINCT FROM NEW.user_id OR p.access_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'a code is for the login of a participant who has a username';
    END IF;
    IF NEW.issued_by_user_id IS NULL OR num_nonnulls(NEW.reserved_at, NEW.used_at, NEW.uncertain_at, NEW.cancelled_at) > 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'a code starts open and names who issued it';
    END IF;
    -- FOR SHARE: a right that is being taken away at this moment is seen here, or its code by ascend_code_ends.
    PERFORM 1 FROM public.users WHERE id = NEW.issued_by_user_id AND active AND deleted_at IS NULL
        AND (role = 'super_admin' OR (role = 'programme_admin' AND NEW.purpose = 'first')) FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'whoever gives a code must be an administrator with that right';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.participant_id, NEW.user_id, NEW.purpose, NEW.code_hash, NEW.issued_at, NEW.expires_at)
     IS DISTINCT FROM (OLD.id, OLD.participant_id, OLD.user_id, OLD.purpose, OLD.code_hash, OLD.issued_at, OLD.expires_at)
     OR (NEW.issued_by_user_id IS DISTINCT FROM OLD.issued_by_user_id AND NEW.issued_by_user_id IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'a code keeps its participant, login, purpose and dates';
  END IF;
  IF num_nonnulls(OLD.used_at, OLD.uncertain_at, OLD.cancelled_at) > 0
     AND ((NEW.reserved_at, NEW.reservation_id, NEW.used_at, NEW.uncertain_at, NEW.cancelled_at)
            IS DISTINCT FROM (OLD.reserved_at, OLD.reservation_id, OLD.used_at, OLD.uncertain_at, OLD.cancelled_at)
          OR (NEW.cancelled_by_user_id IS DISTINCT FROM OLD.cancelled_by_user_id AND NEW.cancelled_by_user_id IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'an ended code stays ended';
  END IF;
  IF OLD.reservation_id IS NOT NULL AND NEW.reservation_id IS NOT NULL AND NEW.reservation_id <> OLD.reservation_id THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'ascend_sign_in_code_rules', MESSAGE = 'one request holds a code at a time';
  END IF;
  -- Whoever gave it was deleted (the foreign key empties the column): they may still know the code. The same when they lost
  -- the right while a request held the code: ascend_code_ends passed over it then, so it is not given back now. FOR SHARE as above.
  IF NEW.reserved_at IS NULL AND NEW.cancelled_at IS NULL
     AND ((OLD.issued_by_user_id IS NOT NULL AND NEW.issued_by_user_id IS NULL)
       OR (OLD.reserved_at IS NOT NULL AND NOT EXISTS (
             SELECT 1 FROM public.users WHERE id = NEW.issued_by_user_id AND active AND deleted_at IS NULL
                AND (role = 'super_admin' OR (role = 'programme_admin' AND NEW.purpose = 'first')) FOR SHARE))) THEN
    NEW.cancelled_at := now();
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS ascend_sign_in_code_rules ON public.ascend_sign_in_codes;
CREATE TRIGGER ascend_sign_in_code_rules
  BEFORE INSERT OR UPDATE OR DELETE ON public.ascend_sign_in_codes
  FOR EACH ROW EXECUTE FUNCTION public.ascend_sign_in_code_rules();

-- One place for every way to do it (Users page, data tables, membership, import, completion). A code that a request holds
-- goes on: whoever uses it looks at the login again when the sign-in service has answered (lib/ascend/sign-in-codes.ts).
CREATE OR REPLACE FUNCTION public.ascend_code_ends() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  who uuid;
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    -- FOR SHARE waits for somebody who is issuing a code now, so that the code is seen below.
    SELECT id INTO who FROM public.ascend_participants WHERE user_id = NEW.id FOR SHARE;
    -- And the codes this login gave to others, when it may no longer give them.
    UPDATE public.ascend_sign_in_codes SET cancelled_at = now()
     WHERE issued_by_user_id = NEW.id AND reserved_at IS NULL AND num_nonnulls(used_at, uncertain_at, cancelled_at) = 0
       AND NOT (NEW.active AND NEW.deleted_at IS NULL AND (NEW.role = 'super_admin' OR (NEW.role = 'programme_admin' AND purpose = 'first')));
  ELSIF TG_TABLE_NAME = 'programme_enrolments' THEN
    IF EXISTS (SELECT 1 FROM public.programme_enrolments
                WHERE ascend_participant_id = OLD.ascend_participant_id AND status IN ('active', 'paused', 'completed')) THEN
      RETURN NULL; -- still in
    END IF;
    -- shortcut: no lock here, so a code issued in this very moment stays open. A first code then works only if the
    -- withdrawal is taken back; a renewal works, as the one Super Admin may give to somebody who has left.
    -- lib/mel/membership.ts locks the participant itself. Lock here too when other places withdraw many people at once.
    who := OLD.ascend_participant_id;
  ELSE
    who := NEW.id;
  END IF;
  UPDATE public.ascend_sign_in_codes SET cancelled_at = now()
   WHERE participant_id = who AND reserved_at IS NULL AND used_at IS NULL AND uncertain_at IS NULL AND cancelled_at IS NULL;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS ascend_code_ends ON public.users;
CREATE TRIGGER ascend_code_ends
  AFTER UPDATE OF role, active, deleted_at ON public.users
  FOR EACH ROW WHEN ((OLD.role, OLD.active, OLD.deleted_at) IS DISTINCT FROM (NEW.role, NEW.active, NEW.deleted_at))
  EXECUTE FUNCTION public.ascend_code_ends();
DROP TRIGGER IF EXISTS ascend_code_ends ON public.ascend_participants;
CREATE TRIGGER ascend_code_ends
  AFTER UPDATE OF active ON public.ascend_participants
  FOR EACH ROW WHEN (OLD.active AND NOT NEW.active)
  EXECUTE FUNCTION public.ascend_code_ends();
DROP TRIGGER IF EXISTS ascend_code_ends ON public.programme_enrolments;
CREATE TRIGGER ascend_code_ends
  AFTER UPDATE OF status, ascend_participant_id ON public.programme_enrolments
  FOR EACH ROW WHEN (OLD.ascend_participant_id IS NOT NULL AND (OLD.status, OLD.ascend_participant_id) IS DISTINCT FROM (NEW.status, NEW.ascend_participant_id))
  EXECUTE FUNCTION public.ascend_code_ends();
DROP TRIGGER IF EXISTS ascend_code_ends_delete ON public.programme_enrolments;
CREATE TRIGGER ascend_code_ends_delete
  AFTER DELETE ON public.programme_enrolments
  FOR EACH ROW WHEN (OLD.ascend_participant_id IS NOT NULL)
  EXECUTE FUNCTION public.ascend_code_ends();

CREATE OR REPLACE FUNCTION public.workbook_review_rules() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  s record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_review_rules', MESSAGE = 'a review is kept';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Only the reviewer's name goes, when that login is deleted.
    IF (NEW.id, NEW.programme_id, NEW.enrolment_id, NEW.activity_id, NEW.kind, NEW.submission_id, NEW.comment, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.programme_id, OLD.enrolment_id, OLD.activity_id, OLD.kind, OLD.submission_id, OLD.comment, OLD.created_at)
       OR NEW.reviewer_user_id IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_review_rules', MESSAGE = 'a review is written once';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.reviewer_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_review_rules', MESSAGE = 'a review names who wrote it';
  END IF;
  IF EXISTS (SELECT 1 FROM public.programme_enrolments e
               LEFT JOIN public.ascend_participants p ON p.id = e.ascend_participant_id
               LEFT JOIN public.teachers t ON t.id = e.teacher_id
              WHERE e.id = NEW.enrolment_id AND NEW.reviewer_user_id IN (p.user_id, t.user_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_review_rules', MESSAGE = 'nobody reviews their own work';
  END IF;
  IF NEW.kind = 'reviewed' THEN
    SELECT a.enrolment_id, a.status, a.submitted_by_user_id, v.activity_id INTO s
      FROM public.assignment_submissions a LEFT JOIN public.workbook_activity_versions v ON v.id = a.activity_version_id
     WHERE a.id = NEW.submission_id FOR SHARE OF a;
    IF FOUND AND (s.enrolment_id <> NEW.enrolment_id OR s.activity_id IS DISTINCT FROM NEW.activity_id OR s.status = 'draft'
                  OR s.submitted_by_user_id IS NOT DISTINCT FROM NEW.reviewer_user_id) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_review_rules', MESSAGE = 'a review is about a submission of this participant and activity that was handed in';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.workbook_progress w
                     WHERE w.enrolment_id = NEW.enrolment_id AND w.activity_id = NEW.activity_id AND (w.done_at IS NOT NULL OR w.exempt_at IS NOT NULL)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'workbook_review_rules', MESSAGE = 'an acknowledgement is about an activity that is done';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS workbook_review_rules ON public.workbook_reviews;
CREATE TRIGGER workbook_review_rules
  BEFORE INSERT OR UPDATE OR DELETE ON public.workbook_reviews
  FOR EACH ROW EXECUTE FUNCTION public.workbook_review_rules();

REVOKE EXECUTE ON FUNCTION public.ascend_access_id_kept() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_login_fixed() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_sign_in_code_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ascend_code_ends() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workbook_review_rules() FROM PUBLIC;

DO $$ BEGIN RAISE NOTICE '[_post/033] ASCEND cycle 1 guards installed'; END $$;
