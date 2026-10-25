-- spec 172 AP-A: every active RTT teacher is enrolled in RTT, for EVERY writer.
--
-- teachers rows are written by the admin grid, CSV import, account approval,
-- the seed, the behaviour tests and an older app image. None of them enrols, so
-- the rules live here, always in the default cohort RTT-ALL:
--
--   teachers_rtt_enrolment          a teacher inserted active gets an open
--                                   enrolment (source 'auto'). Deactivating her
--                                   withdraws her open one; reactivating her
--                                   reopens only an enrolment the system closed.
--                                   One an admin closed stays as she left it.
--   teachers_drop_system_enrolment  deleting a teacher (a mistaken row) takes
--                                   her enrolment with her only when the system
--                                   alone made and moved it and nothing hangs
--                                   off it. Otherwise ON DELETE RESTRICT refuses
--                                   the delete, as before.
--   rtt_enrolment_backfill()        the repeatable backfill: every active
--                                   teacher without any RTT enrolment gets an
--                                   open one (source 'backfill'); an inactive
--                                   teacher with real RTT records gets a
--                                   withdrawn one; an inactive teacher with none
--                                   gets nothing. It never writes a teachers
--                                   row, and skips anyone who already has an RTT
--                                   enrolment in any status or cohort.
--
-- enrolled_on is the teacher's created_at (IST), and a withdrawn row's ended_on
-- her last updated_at: both are assumptions, and the reason text says so. The
-- two status_reason texts below are the only marker of "closed by the system";
-- apps/web/src/lib/programmes/rtt-enrolment.ts keeps the same pair.
--
-- The triggers exist before the backfill runs, in this one transaction, and the
-- backfill locks teachers and programme_enrolments against row writes: a
-- teacher written meanwhile by the serving app is either enrolled by the
-- trigger (and then skipped) or waits. An operator may run
-- SELECT * FROM public.rtt_enrolment_backfill() again; a second run writes nothing.
SET LOCAL lock_timeout = '5s';

-- What counts as having taken part in RTT (AP-A "real evidence", plan 7.1 item 2):
-- present or late RTT marks, her own RTT learning records, classroom records and
-- her own teach-back, observation or classroom videos. Not absent or excused
-- marks, pairings, class links or phase fields typed by admins. The predicate is
-- packages/db/scripts/rtt-evidence-sql.ts word for word, with t the teacher.
CREATE OR REPLACE FUNCTION public.teacher_has_rtt_evidence(p_teacher uuid) RETURNS boolean
LANGUAGE sql STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = p_teacher AND (
       EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.teacher_id = t.id AND a.status IN ('present', 'late'))
    OR EXISTS (SELECT 1 FROM public.observation_cycles c WHERE c.teacher_id = t.id)
    OR EXISTS (SELECT 1 FROM public.sessions s WHERE s.teacher_id = t.id)
    OR EXISTS (SELECT 1 FROM public.course_outlines o WHERE o.owner_teacher_id = t.id)
    OR EXISTS (SELECT 1 FROM public.assessments x WHERE x.teacher_id = t.id)
    OR (t.user_id IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.rtt_progress p WHERE p.user_id = t.user_id)
      OR EXISTS (SELECT 1 FROM public.quiz_attempts qa JOIN public.quizzes q ON q.id = qa.quiz_id
                  WHERE qa.user_id = t.user_id AND q.rtt_subject_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.quiz_submissions qs JOIN public.quizzes q ON q.id = qs.quiz_id
                  WHERE qs.user_id = t.user_id AND q.rtt_subject_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.scorm_attempts sa WHERE sa.user_id = t.user_id)
      OR EXISTS (SELECT 1 FROM public.video_submissions v WHERE v.submitted_by_user_id = t.user_id
                  AND v.context_type IN ('teach_back', 'observation_cycle', 'classroom_session'))))
  ))
$$;

CREATE OR REPLACE FUNCTION public.teachers_rtt_enrolment() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  rtt constant uuid := '00000000-0000-0000-0000-000000000101';
  rtt_all constant uuid := '00000000-0000-0000-0000-000000000201';
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  actor uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.active IS NOT DISTINCT FROM OLD.active THEN
    RETURN NULL;
  END IF;
  IF NOT NEW.active THEN
    IF TG_OP = 'UPDATE' THEN
      UPDATE public.programme_enrolments
         SET status = 'withdrawn', ended_on = greatest(enrolled_on, today),
             status_reason = 'Teacher record deactivated', status_changed_at = now(),
             status_changed_by_user_id = actor, updated_at = now()
       WHERE teacher_id = NEW.id AND programme_id = rtt AND status IN ('active', 'paused');
    END IF;
    RETURN NULL;  -- inserted inactive: she never took part, so no enrolment
  END IF;
  IF EXISTS (SELECT 1 FROM public.programme_enrolments
              WHERE teacher_id = NEW.id AND programme_id = rtt AND status IN ('active', 'paused')) THEN
    RETURN NULL;
  END IF;
  -- Reactivated: reopen the latest enrolment the system closed (this rule or the backfill).
  UPDATE public.programme_enrolments
     SET status = 'active', ended_on = NULL, status_reason = 'Teacher record reactivated',
         status_changed_at = now(), status_changed_by_user_id = actor, updated_at = now()
   WHERE id = (SELECT id FROM public.programme_enrolments
                WHERE teacher_id = NEW.id AND programme_id = rtt AND status = 'withdrawn'
                  AND status_reason IN ('Teacher record deactivated', 'Teacher record inactive at the RTT backfill')
                ORDER BY ended_on DESC NULLS LAST, created_at DESC
                LIMIT 1);
  IF FOUND THEN
    RETURN NULL;
  END IF;
  -- An admin-closed RTT enrolment (completed, withdrawn by hand) stays as she left it.
  IF NOT EXISTS (SELECT 1 FROM public.programme_enrolments WHERE teacher_id = NEW.id AND programme_id = rtt) THEN
    INSERT INTO public.programme_enrolments (programme_id, cohort_id, teacher_id, status, source,
                                             status_changed_at, status_changed_by_user_id)
    VALUES (rtt, rtt_all, NEW.id, 'active', 'auto', now(), actor);
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS teachers_rtt_enrolment ON public.teachers;
CREATE TRIGGER teachers_rtt_enrolment
  AFTER INSERT OR UPDATE OF active ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.teachers_rtt_enrolment();

-- A completed RTT cycle (enrolment_completions, ON DELETE RESTRICT) keeps the
-- enrolment, so the teacher delete is then refused in words, as any other record's.
-- The enrolment is locked first: a record being written under it (its foreign key
-- holds KEY SHARE) commits before the DELETE takes its snapshot and so keeps it,
-- where enrolment_phases' ON DELETE CASCADE would otherwise take a new phase row.
CREATE OR REPLACE FUNCTION public.teachers_drop_system_enrolment() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1 FROM public.programme_enrolments e
   WHERE e.teacher_id = OLD.id AND e.programme_id = '00000000-0000-0000-0000-000000000101'
     FOR UPDATE;
  DELETE FROM public.programme_enrolments e
   WHERE e.teacher_id = OLD.id AND e.programme_id = '00000000-0000-0000-0000-000000000101'
     AND e.source IN ('auto', 'backfill')
     AND (e.status = 'active' OR (e.status = 'withdrawn' AND e.status_reason IN
          ('Teacher record deactivated', 'Teacher record inactive at the RTT backfill')))
     AND NOT EXISTS (SELECT 1 FROM public.assignment_submissions s WHERE s.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.enrolment_phases p WHERE p.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.mentor_pairings m WHERE m.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.certifications c WHERE c.source_enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.enrolment_completions c WHERE c.enrolment_id = e.id);
  RETURN OLD;
END
$$;

DROP TRIGGER IF EXISTS teachers_drop_system_enrolment ON public.teachers;
CREATE TRIGGER teachers_drop_system_enrolment
  BEFORE DELETE ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.teachers_drop_system_enrolment();

CREATE OR REPLACE FUNCTION public.rtt_enrolment_backfill()
RETURNS TABLE (closed bigint, enrolled bigint, withdrawn bigint, left_out bigint)
LANGUAGE plpgsql
AS $$
DECLARE
  rtt constant uuid := '00000000-0000-0000-0000-000000000101';
  rtt_all constant uuid := '00000000-0000-0000-0000-000000000201';
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  LOCK TABLE public.teachers IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.programme_enrolments IN SHARE ROW EXCLUSIVE MODE;
  -- An open enrolment of an inactive teacher (written by hand before this release).
  UPDATE public.programme_enrolments e
     SET status = 'withdrawn', ended_on = greatest(e.enrolled_on, today), status_reason = 'Teacher record deactivated',
         status_changed_at = now(), status_changed_by_user_id = NULL, updated_at = now()
    FROM public.teachers t
   WHERE t.id = e.teacher_id AND NOT t.active AND e.programme_id = rtt AND e.status IN ('active', 'paused');
  GET DIAGNOSTICS closed = ROW_COUNT;
  INSERT INTO public.programme_enrolments (programme_id, cohort_id, teacher_id, status, enrolled_on, source, status_changed_at)
  SELECT rtt, rtt_all, t.id, 'active', least((t.created_at AT TIME ZONE 'Asia/Kolkata')::date, today), 'backfill', now()
    FROM public.teachers t
   WHERE t.active
     AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = rtt);
  GET DIAGNOSTICS enrolled = ROW_COUNT;
  INSERT INTO public.programme_enrolments (programme_id, cohort_id, teacher_id, status, enrolled_on, ended_on,
                                           status_reason, source, status_changed_at)
  SELECT rtt, rtt_all, t.id, 'withdrawn', x.since,
         greatest(x.since, least((t.updated_at AT TIME ZONE 'Asia/Kolkata')::date, today)),
         'Teacher record inactive at the RTT backfill', 'backfill', now()
    FROM public.teachers t
   CROSS JOIN LATERAL (SELECT least((t.created_at AT TIME ZONE 'Asia/Kolkata')::date, today) AS since) x
   WHERE NOT t.active AND public.teacher_has_rtt_evidence(t.id)
     AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = rtt);
  GET DIAGNOSTICS withdrawn = ROW_COUNT;
  SELECT count(*) INTO left_out
    FROM public.teachers t
   WHERE NOT t.active
     AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = rtt);
  RETURN NEXT;
END
$$;

REVOKE EXECUTE ON FUNCTION public.teacher_has_rtt_evidence(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.teachers_rtt_enrolment() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.teachers_drop_system_enrolment() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rtt_enrolment_backfill() FROM PUBLIC;

DO $$
DECLARE
  r record;
BEGIN
  SELECT * INTO r FROM public.rtt_enrolment_backfill();
  RAISE NOTICE '[_post/024] RTT enrolment: % open enrolments of inactive teachers closed, % active teachers enrolled, % inactive teachers with RTT records recorded as withdrawn, % inactive teachers with no RTT record left without one',
    r.closed, r.enrolled, r.withdrawn, r.left_out;
END $$;

-- Self-check: the two invariants catalog-check.ts also reports.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.teachers t
              WHERE t.active AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e
                                              WHERE e.teacher_id = t.id AND e.programme_id = '00000000-0000-0000-0000-000000000101')) THEN
    RAISE EXCEPTION '[_post/024] an active teacher has no RTT enrolment';
  END IF;
  IF EXISTS (SELECT 1 FROM public.programme_enrolments e JOIN public.teachers t ON t.id = e.teacher_id
              WHERE NOT t.active AND e.programme_id = '00000000-0000-0000-0000-000000000101'
                AND e.status IN ('active', 'paused')) THEN
    RAISE EXCEPTION '[_post/024] an inactive teacher has an open RTT enrolment';
  END IF;
END $$;
