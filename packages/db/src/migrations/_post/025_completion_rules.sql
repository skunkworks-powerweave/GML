-- spec 172 AP-J: what completing a programme means, applied for EVERY writer.
--
-- Migration 0051 made the tables: completion_rules (a programme's or a
-- cohort's rule, inactive until an admin turns it on), completion_rule_items
-- (the listed phases, tasks and sessions) and enrolment_completions (one live
-- record per enrolment and rule). This file is the one definition of "met"
-- and its application:
--
--   completion_rule_status(enrolments, now)
--                       the figures of every rule that applies to each
--                       enrolment, active or not, and whether it is met. The
--                       pages read it (lib/programmes/completion.ts); nothing
--                       else counts completion.
--   apply_programme_completion(enrolment, check_lapse)
--                       records what is met: an 'auto' completion per met
--                       active rule, once per rule (a revoked one is never
--                       recorded again), only for an active enrolment and
--                       never for an administrator's own. A closing rule
--                       completes the enrolment; a cycle rule (RTT, which
--                       never closes) records beside the open enrolment. With
--                       check_lapse, a live automatic completion whose rule is
--                       no longer met is marked lapsed (and cleared once met
--                       again); the completion itself is never undone here.
--   completion_recheck  the constraint triggers on the evidence (marks,
--                       attempts, phases) and on an enrolment's status or
--                       cohort. DEFERRED: they run at the writer's commit, in
--                       its transaction, so the admin's attendance sheet, the
--                       grids and their CSV, approvals and raw SQL all count,
--                       and none of them calls anything. Once per enrolment
--                       per transaction. A failure is a WARNING: the writer's
--                       own save never fails because of completion.
--   programme_enrolment_reopen_revokes
--                       an enrolment moved out of completed another way (the
--                       grid's Status column) revokes the record that closed
--                       it, with the new status reason, and audits it.
--   completion_rule_activated
--                       turning a rule on completes, at that commit, everyone
--                       who already meets it.
--   programme_completion_sweep(cohort, rule)
--                       every active enrolment under an active rule, one at a
--                       time, a failure skipping only that one. The worker
--                       runs it nightly (what no write announces: a required
--                       session's time passing, an evaluation SKIP LOCKED
--                       skipped); the cohort page's "Check completion now" and
--                       activation run it narrowed. It checks no lapse: a
--                       changed rule never flags people completed under the
--                       old one.
--
-- Locks: apply takes the enrolment FOR NO KEY UPDATE SKIP LOCKED and never
-- waits for it. A mark or an attempt share-locks its enrolment (_post/022)
-- until its own commit, where its own trigger evaluates it, so a writer
-- holding the enrolment is skipped, not waited for: no deadlock with it. Two
-- writers committing on one enrolment at the same instant can both skip
-- recording it; the nightly sweep completes it then. A lapse has no such
-- backstop, so it is checked without the enrolment: a correction committed
-- while a sweep or another writer holds her is still flagged.
-- Apply can wait on a completion row another transaction wrote and has not
-- committed: the record it would insert, or the one it would flag. A deadlock
-- there fails only that evaluation (the WARNING below). So that the writer's
-- own statements are never in one, every other writer of enrolment_completions
-- locks the enrolment row before it writes a completion row.
--
-- While no rule is active (the release state) a write costs one probe of
-- completion_rules. Idempotent: CREATE OR REPLACE and DROP TRIGGER IF EXISTS.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.completion_rule_status(p_enrolments uuid[], p_now timestamptz)
RETURNS TABLE (enrolment_id uuid, rule_id uuid,
  sessions_required int, sessions_held int, sessions_attended int,
  phases_required int, phases_done int, tasks_required int, tasks_done int,
  missing_phase_ids uuid[], missing_assignment_ids uuid[], met boolean)
LANGUAGE sql STABLE
AS $$
  WITH r AS (
    SELECT e.id AS enrolment_id, e.cohort_id, e.teacher_id, cr.id AS rule_id, cr.min_attendance_pct AS pct
      FROM public.programme_enrolments e
      JOIN public.completion_rules cr ON cr.programme_id = e.programme_id AND (cr.cohort_id IS NULL OR cr.cohort_id = e.cohort_id)
     WHERE e.id = ANY (p_enrolments)
  ), s AS (
    -- Required sessions that apply to her: not cancelled, of her cohort (RTT sessions have none).
    -- Held: marked held, or scheduled and past. Attended: present or late (excused is not), by
    -- enrolment, or by teacher on an RTT session.
    SELECT r.enrolment_id, r.rule_id, count(*)::int AS required,
      count(*) FILTER (WHERE ss.status = 'held' OR (ss.status = 'scheduled' AND ss.scheduled_at < p_now))::int AS held,
      count(*) FILTER (WHERE (ss.status = 'held' OR (ss.status = 'scheduled' AND ss.scheduled_at < p_now))
        AND EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.rtt_session_id = ss.id AND a.status IN ('present', 'late')
                      AND (a.enrolment_id = r.enrolment_id
                           OR (ss.programme_id = '00000000-0000-0000-0000-000000000101' AND a.teacher_id = r.teacher_id))))::int AS attended
      FROM r JOIN public.completion_rule_items i ON i.rule_id = r.rule_id AND i.rtt_session_id IS NOT NULL
      JOIN public.rtt_sessions ss ON ss.id = i.rtt_session_id
     WHERE ss.status <> 'cancelled' AND (ss.cohort_id IS NULL OR ss.cohort_id = r.cohort_id)
     GROUP BY 1, 2
  ), ph AS (
    SELECT r.enrolment_id, r.rule_id, count(*)::int AS required,
      count(*) FILTER (WHERE ep.status IN ('completed', 'exempt'))::int AS done,
      array_agg(i.phase_id ORDER BY i.phase_id) FILTER (WHERE ep.status IS NULL OR ep.status NOT IN ('completed', 'exempt')) AS missing
      FROM r JOIN public.completion_rule_items i ON i.rule_id = r.rule_id AND i.phase_id IS NOT NULL
      LEFT JOIN public.enrolment_phases ep ON ep.enrolment_id = r.enrolment_id AND ep.phase_id = i.phase_id
     GROUP BY 1, 2
  ), tk AS (
    -- A listed task stays required when it is closed (active off): explicit is explicit.
    -- Done: approved, or submitted for a task that needs no review.
    SELECT r.enrolment_id, r.rule_id, count(*)::int AS required,
      count(*) FILTER (WHERE x.done)::int AS done,
      array_agg(a.id ORDER BY a.id) FILTER (WHERE NOT x.done) AS missing
      FROM r JOIN public.completion_rule_items i ON i.rule_id = r.rule_id AND i.assignment_id IS NOT NULL
      JOIN public.assignments a ON a.id = i.assignment_id AND (a.cohort_id IS NULL OR a.cohort_id = r.cohort_id)
      CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.assignment_submissions sb
             WHERE sb.assignment_id = a.id AND sb.enrolment_id = r.enrolment_id
               AND (sb.status = 'approved' OR (sb.status = 'submitted' AND NOT a.requires_review))) AS done) x
     GROUP BY 1, 2
  )
  -- Met: at least one real requirement, and every one satisfied. Attendance needs every listed
  -- session held and attended * 100 >= pct * sessions, in integers (80% of 7 sessions is 6).
  SELECT r.enrolment_id, r.rule_id,
    coalesce(s.required, 0), coalesce(s.held, 0), coalesce(s.attended, 0),
    coalesce(ph.required, 0), coalesce(ph.done, 0), coalesce(tk.required, 0), coalesce(tk.done, 0),
    coalesce(ph.missing, '{}'), coalesce(tk.missing, '{}'),
    ( ((r.pct > 0 AND coalesce(s.required, 0) > 0) OR coalesce(ph.required, 0) > 0 OR coalesce(tk.required, 0) > 0)
      AND (r.pct = 0 OR (coalesce(s.required, 0) > 0 AND s.held = s.required AND s.attended * 100 >= r.pct * s.required))
      AND coalesce(ph.done, 0) = coalesce(ph.required, 0)
      AND coalesce(tk.done, 0) = coalesce(tk.required, 0) )
    FROM r LEFT JOIN s USING (enrolment_id, rule_id) LEFT JOIN ph USING (enrolment_id, rule_id) LEFT JOIN tk USING (enrolment_id, rule_id)
$$;

CREATE OR REPLACE FUNCTION public.apply_programme_completion(p_enrolment uuid, p_check_lapse boolean) RETURNS int
LANGUAGE plpgsql
AS $$
DECLARE
  v_e record;
  v_locked boolean;
  v_st record;
  v_status text;
  v_own_admin boolean;
  v_figures jsonb;
  v_completion uuid;
  v_recorded int := 0;
BEGIN
  -- Never waits for the enrolment (see the header). Not locked: gone, or another writer
  -- holds it and comes back to it at its own commit; the nightly sweep catches the rest.
  -- Nothing comes back for a lapse, so that is still checked below.
  SELECT pe.id, pe.programme_id, pe.status, pe.enrolled_on, coalesce(ap.user_id, t.user_id) AS person_user INTO v_e
    FROM public.programme_enrolments pe
    LEFT JOIN public.ascend_participants ap ON ap.id = pe.ascend_participant_id
    LEFT JOIN public.teachers t ON t.id = pe.teacher_id
   WHERE pe.id = p_enrolment
     FOR NO KEY UPDATE OF pe SKIP LOCKED;
  v_locked := FOUND;
  IF NOT v_locked AND NOT p_check_lapse THEN
    RETURN 0;
  END IF;
  IF v_locked THEN
    v_status := v_e.status;
    -- An administrator's own enrolment is completed by another administrator.
    v_own_admin := EXISTS (SELECT 1 FROM public.users u
                            WHERE u.id = v_e.person_user AND u.role IN ('programme_admin', 'super_admin'));
  END IF;

  -- Cycle rules first; a closing rule that completes the enrolment ends recording.
  FOR v_st IN
    SELECT s.rule_id, s.met, s.sessions_required, s.sessions_held, s.sessions_attended,
           s.phases_required, s.phases_done, s.tasks_required, s.tasks_done,
           cr.closes_enrolment, cr.min_attendance_pct
      FROM public.completion_rule_status(ARRAY[p_enrolment], now()) s
      JOIN public.completion_rules cr ON cr.id = s.rule_id
     WHERE cr.active
     ORDER BY cr.closes_enrolment, cr.id
  LOOP
    v_figures := jsonb_build_object(
      'sessions', jsonb_build_object('required', v_st.sessions_required, 'held', v_st.sessions_held, 'attended', v_st.sessions_attended),
      'phases', jsonb_build_object('required', v_st.phases_required, 'done', v_st.phases_done),
      'tasks', jsonb_build_object('required', v_st.tasks_required, 'done', v_st.tasks_done),
      'minAttendancePct', v_st.min_attendance_pct);

    -- A correction after an automatic completion flags it, and only flags it; met again clears it.
    -- Unlocked, the record's own row lock and the guard below serialise two commits flagging it.
    IF p_check_lapse THEN
      UPDATE public.enrolment_completions c
         SET lapsed_at = CASE WHEN v_st.met THEN NULL ELSE now() END, updated_at = now()
       WHERE c.enrolment_id = p_enrolment AND c.rule_id = v_st.rule_id AND c.method = 'auto' AND c.revoked_at IS NULL
         AND ((v_st.met AND c.lapsed_at IS NOT NULL) OR (NOT v_st.met AND c.lapsed_at IS NULL));
      IF FOUND THEN
        INSERT INTO public.audit_log (action, entity_type, entity_id, metadata)
        VALUES (CASE WHEN v_st.met THEN 'programme_enrolment.completion_restored' ELSE 'programme_enrolment.completion_lapsed' END,
                'programme_enrolment', p_enrolment::text, jsonb_build_object('ruleId', v_st.rule_id, 'figures', v_figures));
      END IF;
    END IF;

    CONTINUE WHEN NOT v_locked OR NOT v_st.met OR v_status <> 'active' OR v_own_admin;
    -- Once per rule: a record of any kind, live or revoked, means it is never recorded automatically again.
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.enrolment_completions c
                           WHERE c.enrolment_id = p_enrolment AND c.rule_id = v_st.rule_id);
    INSERT INTO public.enrolment_completions (enrolment_id, programme_id, rule_id, method, closed_enrolment, evidence)
    VALUES (p_enrolment, v_e.programme_id, v_st.rule_id, 'auto', v_st.closes_enrolment, v_figures)
    ON CONFLICT (enrolment_id, (coalesce(rule_id, '00000000-0000-0000-0000-000000000000'::uuid))) WHERE revoked_at IS NULL
    DO NOTHING
    RETURNING id INTO v_completion;
    CONTINUE WHEN NOT FOUND;
    v_recorded := v_recorded + 1;
    INSERT INTO public.audit_log (action, entity_type, entity_id, metadata)
    VALUES ('programme_enrolment.completed_automatically', 'programme_enrolment', p_enrolment::text,
            jsonb_build_object('ruleId', v_st.rule_id, 'closedEnrolment', v_st.closes_enrolment, 'evidence', v_figures));
    IF v_st.closes_enrolment THEN
      UPDATE public.programme_enrolments
         SET status = 'completed', ended_on = greatest(v_e.enrolled_on, (now() AT TIME ZONE 'Asia/Kolkata')::date),
             status_changed_at = now(), status_changed_by_user_id = NULL, status_reason = NULL, updated_at = now()
       WHERE id = p_enrolment;
      v_status := 'completed';
    END IF;
  END LOOP;
  RETURN v_recorded;
END
$$;

CREATE OR REPLACE FUNCTION public.completion_recheck() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ids uuid[] := '{}';
  v_id uuid;
  v_key text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.completion_rules WHERE active) THEN
    RETURN NULL;
  END IF;
  -- The enrolment the row is for, as written and, for a change or a delete, as it was.
  IF TG_TABLE_NAME = 'programme_enrolments' THEN
    v_ids := ARRAY[NEW.id];
  ELSIF TG_TABLE_NAME = 'rtt_attendance' THEN
    -- An RTT mark is keyed by teacher: her RTT enrolment, the open one first.
    IF TG_OP <> 'DELETE' THEN
      v_ids := v_ids || coalesce(NEW.enrolment_id,
        (SELECT e.id FROM public.programme_enrolments e
          WHERE e.programme_id = '00000000-0000-0000-0000-000000000101' AND e.teacher_id = NEW.teacher_id
          ORDER BY (e.status = 'active') DESC, e.enrolled_on DESC, e.id LIMIT 1));
    END IF;
    IF TG_OP <> 'INSERT' THEN
      v_ids := v_ids || coalesce(OLD.enrolment_id,
        (SELECT e.id FROM public.programme_enrolments e
          WHERE e.programme_id = '00000000-0000-0000-0000-000000000101' AND e.teacher_id = OLD.teacher_id
          ORDER BY (e.status = 'active') DESC, e.enrolled_on DESC, e.id LIMIT 1));
    END IF;
  ELSE  -- assignment_submissions, enrolment_phases
    IF TG_OP <> 'DELETE' THEN
      v_ids := v_ids || NEW.enrolment_id;
    END IF;
    IF TG_OP <> 'INSERT' THEN
      v_ids := v_ids || OLD.enrolment_id;
    END IF;
  END IF;
  FOREACH v_id IN ARRAY v_ids LOOP
    CONTINUE WHEN v_id IS NULL;
    -- Once per enrolment per transaction: every deferred event runs after the last write.
    v_key := 'gml.completion_' || replace(v_id::text, '-', '');
    CONTINUE WHEN current_setting(v_key, true) = '1';
    PERFORM set_config(v_key, '1', true);
    BEGIN
      PERFORM public.apply_programme_completion(v_id, true);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[completion] enrolment % not evaluated: %', v_id, SQLERRM;
    END;
  END LOOP;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.programme_enrolment_reopen_revokes() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  -- Whoever changed the status, when the writer stamped it (the grid does); else nobody known.
  v_by uuid := CASE WHEN NEW.status_changed_at IS DISTINCT FROM OLD.status_changed_at THEN NEW.status_changed_by_user_id END;
BEGIN
  -- lib/programmes/completion.ts revokes before it reopens, so this finds nothing then.
  WITH revoked AS (
    UPDATE public.enrolment_completions c
       SET revoked_at = now(), revoked_by_user_id = v_by,
           revoke_reason = coalesce(nullif(btrim(NEW.status_reason), ''), 'status changed from completed'), updated_at = now()
     WHERE c.enrolment_id = NEW.id AND c.closed_enrolment AND c.revoked_at IS NULL
    RETURNING c.id, c.rule_id
  )
  INSERT INTO public.audit_log (user_id, action, entity_type, entity_id, metadata)
  SELECT v_by, 'programme_enrolment.completion_revoked', 'programme_enrolment', NEW.id::text,
         jsonb_build_object('completionId', revoked.id, 'ruleId', revoked.rule_id, 'reopened', NEW.status IN ('active', 'paused'))
    FROM revoked;
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.programme_completion_sweep(p_cohort uuid DEFAULT NULL, p_rule uuid DEFAULT NULL) RETURNS int
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid;
  v_recorded int := 0;
BEGIN
  FOR v_id IN
    SELECT DISTINCT e.id
      FROM public.programme_enrolments e
      JOIN public.completion_rules cr ON cr.active AND cr.programme_id = e.programme_id
                                     AND (cr.cohort_id IS NULL OR cr.cohort_id = e.cohort_id)
     WHERE e.status = 'active'
       AND (p_cohort IS NULL OR e.cohort_id = p_cohort)
       AND (p_rule IS NULL OR cr.id = p_rule)
     ORDER BY e.id
  LOOP
    BEGIN
      v_recorded := v_recorded + public.apply_programme_completion(v_id, false);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[completion] enrolment % not evaluated: %', v_id, SQLERRM;
    END;
  END LOOP;
  RETURN v_recorded;
END
$$;

CREATE OR REPLACE FUNCTION public.completion_rule_activated() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM public.programme_completion_sweep(NULL, NEW.id);
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS completion_recheck_attendance ON public.rtt_attendance;
CREATE CONSTRAINT TRIGGER completion_recheck_attendance
  AFTER INSERT OR UPDATE OR DELETE ON public.rtt_attendance
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.completion_recheck();

DROP TRIGGER IF EXISTS completion_recheck_submission ON public.assignment_submissions;
CREATE CONSTRAINT TRIGGER completion_recheck_submission
  AFTER INSERT OR UPDATE OF status ON public.assignment_submissions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.completion_recheck();

DROP TRIGGER IF EXISTS completion_recheck_phase ON public.enrolment_phases;
CREATE CONSTRAINT TRIGGER completion_recheck_phase
  AFTER INSERT OR UPDATE OR DELETE ON public.enrolment_phases
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.completion_recheck();

DROP TRIGGER IF EXISTS completion_recheck_enrolment ON public.programme_enrolments;
CREATE CONSTRAINT TRIGGER completion_recheck_enrolment
  AFTER UPDATE OF status, cohort_id ON public.programme_enrolments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.status = 'active' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.cohort_id IS DISTINCT FROM NEW.cohort_id))
  EXECUTE FUNCTION public.completion_recheck();

DROP TRIGGER IF EXISTS programme_enrolment_reopen_revokes ON public.programme_enrolments;
CREATE TRIGGER programme_enrolment_reopen_revokes
  AFTER UPDATE OF status ON public.programme_enrolments
  FOR EACH ROW WHEN (OLD.status = 'completed' AND NEW.status <> 'completed')
  EXECUTE FUNCTION public.programme_enrolment_reopen_revokes();

DROP TRIGGER IF EXISTS completion_rule_activated ON public.completion_rules;
CREATE CONSTRAINT TRIGGER completion_rule_activated
  AFTER UPDATE OF active ON public.completion_rules
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.active AND NOT OLD.active)
  EXECUTE FUNCTION public.completion_rule_activated();

REVOKE EXECUTE ON FUNCTION public.completion_rule_status(uuid[], timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.apply_programme_completion(uuid, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.completion_recheck() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_enrolment_reopen_revokes() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_completion_sweep(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.completion_rule_activated() FROM PUBLIC;

-- Self-check: the six triggers (the five constraint ones deferred), no function
-- PUBLIC may run, and no figures for no enrolment.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_trigger
       WHERE NOT tgisinternal AND tgname IN ('completion_recheck_attendance', 'completion_recheck_submission', 'completion_recheck_phase',
                                             'completion_recheck_enrolment', 'programme_enrolment_reopen_revokes', 'completion_rule_activated')) <> 6 THEN
    RAISE EXCEPTION '[_post/025] a completion trigger is missing';
  END IF;
  IF (SELECT count(*) FROM pg_trigger
       WHERE NOT tgisinternal AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred
         AND tgname IN ('completion_recheck_attendance', 'completion_recheck_submission', 'completion_recheck_phase',
                        'completion_recheck_enrolment', 'completion_rule_activated')) <> 5 THEN
    RAISE EXCEPTION '[_post/025] a completion trigger does not run at commit';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.oid IN ('public.completion_rule_status(uuid[], timestamptz)'::regprocedure,
                              'public.apply_programme_completion(uuid, boolean)'::regprocedure,
                              'public.completion_recheck()'::regprocedure,
                              'public.programme_enrolment_reopen_revokes()'::regprocedure,
                              'public.programme_completion_sweep(uuid, uuid)'::regprocedure,
                              'public.completion_rule_activated()'::regprocedure)
                AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))) THEN
    RAISE EXCEPTION '[_post/025] PUBLIC may run a completion function';
  END IF;
  IF EXISTS (SELECT 1 FROM public.completion_rule_status('{}'::uuid[], now())) THEN
    RAISE EXCEPTION '[_post/025] completion_rule_status answered for no enrolment';
  END IF;
  RAISE NOTICE '[_post/025] completion rules installed';
END $$;
