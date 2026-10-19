-- spec 172 review follow-ups (DB-1, DB-5, DB-7, DB-8; RTT-5): rules the first
-- drafts of _post/018, 019 and 021 left open. Those files are applied already
-- (to scratch databases), so each rule changes here, with CREATE OR REPLACE.
--
--   DB-1   moving a session or an enrolment may not strand attendance marks.
--          rtt_attendance_consistent judged a mark only when the mark was
--          written, so changing a session's programme or cohort, or an
--          enrolment's cohort, left marks that progress.ts silently drops (it
--          joins on s.cohort_id = e.cohort_id). rtt_mark_fits is that rule as
--          one question, asked by the mark's own trigger and by the two new
--          triggers that guard the move, under the same constraint name.
--          A mark now share-locks its session and enrolment, so a move that
--          races a mark waits for it and then sees it (the move's check reads
--          committed marks only).
--   DB-5   lock order. 019's header put the certification before the role, but
--          a role's own edit (the grid) has locked the role's row before any
--          trigger can reach the certification, so revoking a certification
--          (certification first) deadlocked with it. The order is now: the
--          role (programme_staff), then its certification, then the session.
--          The revoke action takes it, and session_staff_consistent follows
--          it. Left as before: an admin editing a certification's own dates
--          in the grid still locks the certification first (certification_
--          follow_up then updates the roles), and can deadlock with an edit
--          of a role on it at the same instant; Postgres aborts one of them
--          with 40P01 and nothing is corrupted.
--   DB-7   a file moved between attempts: both the attempt it leaves and the
--          one it joins must be drafts.
--   DB-8   a school change after a transfer dated ahead (RTT-5): the 'auto'
--          posting opens no earlier than the posting it closes ends.

SET LOCAL lock_timeout = '5s';

-- ── DB-1 ─────────────────────────────────────────────────────────────────────

-- Does a mark with this key fit a session of this programme and cohort? RTT
-- marks are keyed by teacher; every other programme's by an enrolment of the
-- session's cohort.
CREATE OR REPLACE FUNCTION public.rtt_mark_fits(p_programme uuid, p_cohort uuid, p_teacher uuid, p_enrolment uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT CASE WHEN p_programme = '00000000-0000-0000-0000-000000000101'
              THEN p_teacher IS NOT NULL
              ELSE EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.id = p_enrolment AND e.cohort_id = p_cohort)
         END
$$;

CREATE OR REPLACE FUNCTION public.rtt_attendance_consistent() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  s record;
BEGIN
  SELECT programme_id, cohort_id, status INTO s FROM public.rtt_sessions WHERE id = NEW.rtt_session_id FOR SHARE;
  IF NOT FOUND THEN RETURN NEW; END IF; -- the foreign key reports it
  IF NEW.enrolment_id IS NOT NULL THEN
    PERFORM 1 FROM public.programme_enrolments WHERE id = NEW.enrolment_id FOR SHARE;
  END IF;
  IF TG_OP = 'INSERT' AND s.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent', MESSAGE = 'the session is cancelled';
  END IF;
  IF NOT public.rtt_mark_fits(s.programme_id, s.cohort_id, NEW.teacher_id, NEW.enrolment_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent',
      MESSAGE = CASE WHEN s.programme_id = '00000000-0000-0000-0000-000000000101'
                     THEN 'an RTT mark is for a teacher'
                     ELSE 'a mark is for an enrolment in the session''s cohort' END;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.rtt_session_keeps_attendance() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM public.rtt_attendance a
        WHERE a.rtt_session_id = NEW.id
          AND NOT public.rtt_mark_fits(NEW.programme_id, NEW.cohort_id, a.teacher_id, a.enrolment_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent',
      MESSAGE = 'this change would leave attendance marks on the session that no longer fit it; remove the marks first';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS rtt_session_keeps_attendance ON public.rtt_sessions;
CREATE TRIGGER rtt_session_keeps_attendance
  AFTER UPDATE OF programme_id, cohort_id ON public.rtt_sessions
  FOR EACH ROW WHEN (OLD.programme_id IS DISTINCT FROM NEW.programme_id OR OLD.cohort_id IS DISTINCT FROM NEW.cohort_id)
  EXECUTE FUNCTION public.rtt_session_keeps_attendance();

CREATE OR REPLACE FUNCTION public.programme_enrolment_keeps_attendance() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM public.rtt_attendance a JOIN public.rtt_sessions s ON s.id = a.rtt_session_id
        WHERE a.enrolment_id = NEW.id
          AND NOT public.rtt_mark_fits(s.programme_id, s.cohort_id, a.teacher_id, a.enrolment_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent',
      MESSAGE = 'this change would leave attendance marks of the enrolment on sessions of another cohort; remove the marks first';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS programme_enrolment_keeps_attendance ON public.programme_enrolments;
CREATE TRIGGER programme_enrolment_keeps_attendance
  AFTER UPDATE OF cohort_id, programme_id ON public.programme_enrolments
  FOR EACH ROW WHEN (OLD.cohort_id IS DISTINCT FROM NEW.cohort_id OR OLD.programme_id IS DISTINCT FROM NEW.programme_id)
  EXECUTE FUNCTION public.programme_enrolment_keeps_attendance();

-- ── DB-5 ─────────────────────────────────────────────────────────────────────

-- 019's function with its first two locks swapped: the role, then the certification.
CREATE OR REPLACE FUNCTION public.session_staff_consistent() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  why text;
BEGIN
  IF NEW.removed_at IS NOT NULL THEN RETURN NEW; END IF; -- removing a duty is always allowed
  PERFORM 1 FROM public.programme_staff WHERE id = NEW.programme_staff_id FOR SHARE;
  PERFORM 1 FROM public.certifications c JOIN public.programme_staff p ON p.certification_id = c.id
   WHERE p.id = NEW.programme_staff_id FOR SHARE OF c;
  PERFORM 1 FROM public.rtt_sessions WHERE id = NEW.rtt_session_id FOR SHARE;
  why := public.session_staff_problem(NEW.rtt_session_id, NEW.programme_staff_id, NEW.responsibility);
  IF why IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'session_staff_consistent', MESSAGE = 'session duty refused: ' || why;
  END IF;
  RETURN NEW;
END
$$;

-- ── DB-7 ─────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.assignment_file_while_draft() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  st text;
BEGIN
  -- Id order, so two files moved between the same attempts cannot deadlock.
  FOR st IN
    SELECT status FROM public.assignment_submissions
     WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.submission_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.submission_id END)
     ORDER BY id FOR SHARE
  LOOP
    IF st <> 'draft' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'assignment_file_while_draft', MESSAGE = 'files change only while the attempt is a draft';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

-- ── DB-8 / RTT-5 ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.teachers_keep_posting() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  this_year smallint := extract(year FROM now() AT TIME ZONE 'Asia/Kolkata')::smallint;
  actor uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
  closed_in smallint;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.school_id IS NOT DISTINCT FROM OLD.school_id THEN
    RETURN NULL;
  END IF;
  -- Already recorded (an explicit transfer or correction wrote it first).
  IF EXISTS (SELECT 1 FROM public.teacher_postings
              WHERE teacher_id = NEW.id AND end_year IS NULL AND school_id = NEW.school_id) THEN
    RETURN NULL;
  END IF;
  UPDATE public.teacher_postings
     SET end_year = greatest(this_year, coalesce(start_year, this_year)), updated_at = now()
   WHERE teacher_id = NEW.id AND end_year IS NULL
  RETURNING end_year INTO closed_in;
  -- A transfer dated ahead leaves a posting that starts next year: the new one
  -- starts when that one ends, or the two would overlap.
  INSERT INTO public.teacher_postings (teacher_id, school_id, start_year, source, created_by_user_id)
  VALUES (NEW.id, NEW.school_id, coalesce(closed_in, this_year), 'auto', actor);
  RETURN NULL;
END
$$;

REVOKE EXECUTE ON FUNCTION public.rtt_mark_fits(uuid, uuid, uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rtt_attendance_consistent() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rtt_session_keeps_attendance() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_enrolment_keeps_attendance() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.session_staff_consistent() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.assignment_file_while_draft() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.teachers_keep_posting() FROM PUBLIC;

DO $$
DECLARE
  stranded bigint;
BEGIN
  IF (SELECT count(*) FROM pg_trigger
       WHERE NOT tgisinternal AND tgname IN ('rtt_session_keeps_attendance', 'programme_enrolment_keeps_attendance')) <> 2 THEN
    RAISE EXCEPTION 'review follow-ups: an attendance-keeping trigger is missing';
  END IF;
  -- Marks stranded before this rule existed stay as they are; say how many.
  SELECT count(*) INTO stranded
    FROM public.rtt_attendance a JOIN public.rtt_sessions s ON s.id = a.rtt_session_id
   WHERE NOT public.rtt_mark_fits(s.programme_id, s.cohort_id, a.teacher_id, a.enrolment_id);
  IF stranded > 0 THEN
    RAISE NOTICE '[_post/022] % attendance marks already fit no session; left as they are', stranded;
  END IF;
  RAISE NOTICE '[_post/022] integrity follow-ups installed';
END $$;
