-- spec 172 R4 (RT-13): the training-delivery rules, for every writer (grid,
-- CSV, actions, raw SQL). The admin grid's create and the CSV import validate
-- outside their transaction, so these triggers are the guarantee.
--
--   BD-4             an indigenous_trainer staff row needs its certification
--                    (same person: composite FK) live on valid_from; a session
--                    duty under it needs the certification live on the session
--                    date. Revoking a certification revokes the staff rows on
--                    it; shortening one ends them at its new end.
--   session_staff    same programme as the session; compatible cohort; the
--                    programme role live on the session date (IST; an undated
--                    session: today); duty compatible with the role; an active
--                    login; not on a cancelled session.
--   programme_staff  revoking or ending a role removes its duties from today on
--                    (past duties stay as history); any other change that would
--                    leave such a duty invalid is refused.
--   rtt_sessions     a change of date, programme, cohort or status that would
--                    leave a live duty invalid is refused.
--   rtt_attendance   RTT sessions take teacher keys, others an enrolment of the
--                    session's cohort; no new marks on a cancelled session.
--   observations     by a live training_observer, of a trainer or assistant, two
--                    different people; a submitted observation is immutable.
--
-- Lock order, to keep revoke-vs-staff races deadlock-free: certification, then
-- programme_staff, then the session.

CREATE OR REPLACE FUNCTION public.has_active_certification(p_user uuid, p_kind text, p_on date) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.certifications c
     WHERE c.user_id = p_user AND c.kind = p_kind AND c.revoked_at IS NULL
       AND c.certified_on <= p_on AND (c.valid_until IS NULL OR c.valid_until >= p_on)
  )
$$;

CREATE OR REPLACE FUNCTION public.ist_today() RETURNS date
LANGUAGE sql STABLE
AS $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date $$;

CREATE OR REPLACE FUNCTION public.session_day(p_session uuid) RETURNS date
LANGUAGE sql STABLE
AS $$
  SELECT coalesce((s.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date, public.ist_today())
    FROM public.rtt_sessions s WHERE s.id = p_session
$$;

-- Which programme roles may take which session duty (the capability map, RT-14,
-- mirrors this; a test compares them).
CREATE OR REPLACE FUNCTION public.duty_fits_role(p_duty text, p_role text) RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_duty
    WHEN 'trainer' THEN p_role IN ('trainer', 'indigenous_trainer')
    WHEN 'assistant_trainer' THEN p_role = 'assistant_trainer'
    WHEN 'training_observer' THEN p_role = 'training_observer'
    WHEN 'support' THEN true
    ELSE false
  END
$$;

-- Why a session duty would not be valid now, or NULL when it is.
CREATE OR REPLACE FUNCTION public.session_staff_problem(p_session uuid, p_staff uuid, p_duty text) RETURNS text
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  s record;
  ps record;
  d date;
BEGIN
  SELECT programme_id, cohort_id, status INTO s FROM public.rtt_sessions WHERE id = p_session;
  SELECT p.programme_id, p.cohort_id, p.staff_role, p.user_id, p.valid_from, p.valid_to, p.revoked_at,
         u.active AS user_active, u.deleted_at AS user_deleted_at
    INTO ps
    FROM public.programme_staff p JOIN public.users u ON u.id = p.user_id WHERE p.id = p_staff;
  IF NOT FOUND OR s.status IS NULL THEN RETURN NULL; END IF; -- the foreign keys report it
  d := public.session_day(p_session);
  IF s.status = 'cancelled' THEN RETURN 'the session is cancelled'; END IF;
  IF ps.programme_id <> s.programme_id THEN RETURN 'the role is in another programme'; END IF;
  IF ps.cohort_id IS NOT NULL AND ps.cohort_id IS DISTINCT FROM s.cohort_id THEN
    RETURN 'the role is for another cohort';
  END IF;
  IF ps.revoked_at IS NOT NULL OR ps.valid_from > d OR (ps.valid_to IS NOT NULL AND ps.valid_to < d) THEN
    RETURN 'the role is not live on the session date';
  END IF;
  IF NOT public.duty_fits_role(p_duty, ps.staff_role) THEN RETURN 'the duty does not fit the role'; END IF;
  IF ps.staff_role = 'indigenous_trainer' AND NOT public.has_active_certification(ps.user_id, 'indigenous_trainer', d) THEN
    RETURN 'the certification is not live on the session date';
  END IF;
  IF NOT ps.user_active OR ps.user_deleted_at IS NOT NULL THEN RETURN 'the login is not active'; END IF;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.session_staff_consistent() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  why text;
BEGIN
  IF NEW.removed_at IS NOT NULL THEN RETURN NEW; END IF; -- removing a duty is always allowed
  PERFORM 1 FROM public.certifications c JOIN public.programme_staff p ON p.certification_id = c.id
   WHERE p.id = NEW.programme_staff_id FOR SHARE OF c;
  PERFORM 1 FROM public.programme_staff WHERE id = NEW.programme_staff_id FOR SHARE;
  PERFORM 1 FROM public.rtt_sessions WHERE id = NEW.rtt_session_id FOR SHARE;
  why := public.session_staff_problem(NEW.rtt_session_id, NEW.programme_staff_id, NEW.responsibility);
  IF why IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'session_staff_consistent', MESSAGE = 'session duty refused: ' || why;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS session_staff_consistent ON public.session_staff;
CREATE TRIGGER session_staff_consistent
  BEFORE INSERT OR UPDATE ON public.session_staff
  FOR EACH ROW EXECUTE FUNCTION public.session_staff_consistent();

CREATE OR REPLACE FUNCTION public.programme_staff_certified() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.staff_role = 'indigenous_trainer' AND NEW.revoked_at IS NULL AND NOT EXISTS (
       SELECT 1 FROM public.certifications c
        WHERE c.id = NEW.certification_id AND c.kind = 'indigenous_trainer' AND c.revoked_at IS NULL
          AND c.certified_on <= NEW.valid_from AND (c.valid_until IS NULL OR c.valid_until >= NEW.valid_from)
        FOR SHARE) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'programme_staff_certified',
      MESSAGE = 'an indigenous trainer needs a live indigenous-trainer certification on the start date';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS programme_staff_certified ON public.programme_staff;
CREATE TRIGGER programme_staff_certified
  BEFORE INSERT OR UPDATE OF staff_role, certification_id, valid_from, revoked_at ON public.programme_staff
  FOR EACH ROW EXECUTE FUNCTION public.programme_staff_certified();

CREATE OR REPLACE FUNCTION public.programme_staff_follow_up() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    UPDATE public.session_staff ss SET removed_at = now(), removal_reason = 'role revoked'
     WHERE ss.programme_staff_id = NEW.id AND ss.removed_at IS NULL
       AND public.session_day(ss.rtt_session_id) >= public.ist_today();
  ELSIF NEW.valid_to IS NOT NULL AND NEW.valid_to IS DISTINCT FROM OLD.valid_to THEN
    UPDATE public.session_staff ss SET removed_at = now(), removal_reason = 'role ended'
     WHERE ss.programme_staff_id = NEW.id AND ss.removed_at IS NULL
       AND public.session_day(ss.rtt_session_id) > NEW.valid_to
       AND public.session_day(ss.rtt_session_id) >= public.ist_today();
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.session_staff ss
        WHERE ss.programme_staff_id = NEW.id AND ss.removed_at IS NULL
          AND public.session_day(ss.rtt_session_id) >= public.ist_today()
          AND public.session_staff_problem(ss.rtt_session_id, ss.programme_staff_id, ss.responsibility) IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'session_staff_consistent',
      MESSAGE = 'this change would leave a scheduled session duty invalid; remove the duty first';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS programme_staff_follow_up ON public.programme_staff;
CREATE TRIGGER programme_staff_follow_up
  AFTER UPDATE OF programme_id, cohort_id, staff_role, certification_id, valid_from, valid_to, revoked_at ON public.programme_staff
  FOR EACH ROW EXECUTE FUNCTION public.programme_staff_follow_up();

-- Revoking or shortening a certification ends what rests on it, also when an
-- admin edits the row directly instead of using the revoke action.
CREATE OR REPLACE FUNCTION public.certification_follow_up() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    UPDATE public.programme_staff SET revoked_at = now(), revoke_reason = 'certification revoked', updated_at = now()
     WHERE certification_id = NEW.id AND revoked_at IS NULL;
  ELSIF NEW.valid_until IS NOT NULL AND NEW.valid_until IS DISTINCT FROM OLD.valid_until THEN
    UPDATE public.programme_staff SET revoked_at = now(), revoke_reason = 'certification expired', updated_at = now()
     WHERE certification_id = NEW.id AND revoked_at IS NULL AND valid_from > NEW.valid_until;
    UPDATE public.programme_staff SET valid_to = NEW.valid_until, updated_at = now()
     WHERE certification_id = NEW.id AND revoked_at IS NULL AND (valid_to IS NULL OR valid_to > NEW.valid_until);
  END IF;
  IF NEW.revoked_at IS NULL AND EXISTS (
       SELECT 1 FROM public.programme_staff p
        WHERE p.certification_id = NEW.id AND p.staff_role = 'indigenous_trainer' AND p.revoked_at IS NULL
          AND p.valid_from < NEW.certified_on) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'programme_staff_certified',
      MESSAGE = 'an indigenous-trainer role on this certification starts before it was awarded';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS certification_follow_up ON public.certifications;
CREATE TRIGGER certification_follow_up
  AFTER UPDATE OF certified_on, revoked_at, valid_until ON public.certifications
  FOR EACH ROW EXECUTE FUNCTION public.certification_follow_up();

-- A certification "earned as a teacher" is that teacher's own login.
CREATE OR REPLACE FUNCTION public.certification_teacher_matches() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.teacher_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.teachers t WHERE t.id = NEW.teacher_id AND t.user_id = NEW.user_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'certification_teacher_matches',
      MESSAGE = 'the certified teacher record must belong to the certified login';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS certification_teacher_matches ON public.certifications;
CREATE TRIGGER certification_teacher_matches
  BEFORE INSERT OR UPDATE OF teacher_id, user_id ON public.certifications
  FOR EACH ROW EXECUTE FUNCTION public.certification_teacher_matches();

CREATE OR REPLACE FUNCTION public.rtt_session_keeps_staff() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'cancelled' THEN RETURN NULL; END IF; -- its duties stay as history
  IF EXISTS (
       SELECT 1 FROM public.session_staff ss
        WHERE ss.rtt_session_id = NEW.id AND ss.removed_at IS NULL
          AND public.session_staff_problem(NEW.id, ss.programme_staff_id, ss.responsibility) IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'session_staff_consistent',
      MESSAGE = 'this change would leave a session duty invalid; adjust the staffing first';
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS rtt_session_keeps_staff ON public.rtt_sessions;
CREATE TRIGGER rtt_session_keeps_staff
  AFTER UPDATE OF scheduled_at, programme_id, cohort_id, status ON public.rtt_sessions
  FOR EACH ROW EXECUTE FUNCTION public.rtt_session_keeps_staff();

CREATE OR REPLACE FUNCTION public.rtt_attendance_consistent() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  s record;
BEGIN
  SELECT programme_id, cohort_id, status INTO s FROM public.rtt_sessions WHERE id = NEW.rtt_session_id;
  IF NOT FOUND THEN RETURN NEW; END IF; -- the foreign key reports it
  IF TG_OP = 'INSERT' AND s.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent', MESSAGE = 'the session is cancelled';
  END IF;
  IF s.programme_id = '00000000-0000-0000-0000-000000000101' THEN
    IF NEW.teacher_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent', MESSAGE = 'an RTT mark is for a teacher';
    END IF;
  ELSIF NEW.enrolment_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.programme_enrolments e WHERE e.id = NEW.enrolment_id AND e.cohort_id = s.cohort_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'rtt_attendance_consistent',
      MESSAGE = 'a mark is for an enrolment in the session''s cohort';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS rtt_attendance_consistent ON public.rtt_attendance;
CREATE TRIGGER rtt_attendance_consistent
  BEFORE INSERT OR UPDATE OF rtt_session_id, teacher_id, enrolment_id ON public.rtt_attendance
  FOR EACH ROW EXECUTE FUNCTION public.rtt_attendance_consistent();

CREATE OR REPLACE FUNCTION public.training_observation_consistent() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  obs record;
  tgt record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'submitted' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'training_observation_consistent', MESSAGE = 'a submitted observation cannot change';
  END IF;
  SELECT user_id, responsibility, removed_at INTO obs FROM public.session_staff WHERE id = NEW.observer_session_staff_id;
  SELECT user_id, responsibility INTO tgt FROM public.session_staff WHERE id = NEW.observed_session_staff_id;
  IF obs.responsibility IS DISTINCT FROM 'training_observer' OR obs.removed_at IS NOT NULL
     OR tgt.responsibility NOT IN ('trainer', 'assistant_trainer') OR obs.user_id = tgt.user_id THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'training_observation_consistent',
      MESSAGE = 'an observation is by the staffed training observer, of a trainer or assistant on the same session';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS training_observation_consistent ON public.training_observations;
CREATE TRIGGER training_observation_consistent
  BEFORE INSERT OR UPDATE ON public.training_observations
  FOR EACH ROW EXECUTE FUNCTION public.training_observation_consistent();

REVOKE EXECUTE ON FUNCTION public.has_active_certification(uuid, text, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.ist_today() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.session_day(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.duty_fits_role(text, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.session_staff_problem(uuid, uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.session_staff_consistent() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_staff_certified() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_staff_follow_up() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.certification_follow_up() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.certification_teacher_matches() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rtt_session_keeps_staff() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rtt_attendance_consistent() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.training_observation_consistent() FROM PUBLIC;

-- Every existing mark is an RTT teacher's, so the new key rule holds already.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.rtt_attendance a JOIN public.rtt_sessions s ON s.id = a.rtt_session_id
              WHERE (s.programme_id = '00000000-0000-0000-0000-000000000101') <> (a.teacher_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'training delivery: an attendance row with the wrong participant key';
  END IF;
  RAISE NOTICE '[_post/019] training-delivery rules installed';
END $$;
