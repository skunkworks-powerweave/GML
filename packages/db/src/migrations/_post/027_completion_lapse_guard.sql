-- spec 172 SX-SQL (gate-9 finding completion#0, and its reviews): a
-- completion lapses only by her own records, judged over what it was recorded
-- on. Changing a rule or its sessions, by any path, never flags anyone.
--
-- _post/025's apply_programme_completion(p, true), which every write to her
-- evidence runs at its commit, flagged a live automatic completion lapsed
-- whenever the rule AS IT IS NOW was not met. So a rule changed while off (an
-- item added, the minimum raised) flagged everyone completed under the old
-- version at the next write to any of her evidence: a false "requirements no
-- longer met" warning beside a Revoke form, and a false completion_lapsed
-- audit row (area 3 decision 6: changing a rule never flags people completed
-- under the old one; lapses come only from corrections to her own records).
-- _post/026's sweep instead guessed whether the rule had changed since the
-- record (an item created after it, other required counts or another minimum)
-- and skipped the record if so. The guess is wrong both ways. An item edited
-- in place or moved in from another rule keeps its created_at and the counts:
-- everyone was flagged when the rule was turned on again. A listed session
-- cancelled while the rule is on (the sessions grid allows it), or any real
-- change, alters the counts: a correction to her own records was then never
-- flagged, by her write or by the sweep, against decision 6 and L-14. And a
-- record committed by a writer whose transaction began before an item it was
-- made under is older than that item. Keeping the rule's listed items and
-- reading each session's status, date and cohort again later is not enough
-- either: an administrator cancelling a session she attended, setting a
-- cancelled one back to held, or moving one to a later date then flags her.
--
-- So a record now keeps exactly what counted for her, and is judged over that
-- by her own records alone:
--
--   completion_rule_requirements(enrolment, rule, now)
--                       the rule's items that count for her now, as
--                       completion_rule_status counts them: every listed
--                       phase, the listed tasks of her cohort (or none), and
--                       the listed sessions of her cohort (or none) that were
--                       held (not cancelled; marked held, or scheduled and
--                       past). {"phaseIds", "assignmentIds", "rttSessionIds"}.
--   apply_programme_completion
--                       as _post/025's, and the record's evidence also keeps
--                       those, read in the same statement (and so the same
--                       snapshot) as the figures it was met by:
--                       "requirements", beside minAttendancePct. The
--                       completed_automatically audit row keeps the figures,
--                       as before.
--   completion_requirements_status(enrolment, phases, tasks, sessions, pct)
--                       the figures and "met" of those items on her own
--                       records now: her present or late marks on those
--                       sessions (required and held are their number: each
--                       was held when she was recorded), her completed or
--                       exempt phase records, her approved attempts (or
--                       submitted, for a task that needs no review). Nothing
--                       about an item is read again -- a session's status,
--                       date or cohort, a task's cohort -- so only her own
--                       records move the figures. A task's review rule cannot
--                       change once it has attempts (_post/022), and no
--                       session, phase or task she has a record of can be
--                       deleted (the foreign keys restrict).
--   programme_completion_lapse(enrolment, rule, met, figures)
--                       her live automatic completion of that rule is lapsed
--                       exactly while neither the rule as it is now (met) nor
--                       what it was recorded on is met: so a change to the
--                       rule or its items alone never flags her, a correction
--                       to her own records that breaks what she was recorded
--                       on always does, and met again (either way) clears it.
--                       Either change writes _post/025's audit row
--                       (completion_lapsed or completion_restored, no user,
--                       {ruleId, figures}: for a lapse the figures of what she
--                       was recorded on). Returns whether it changed the
--                       record.
--                       A record from before this file kept no requirements
--                       (none exists on a released database: _post/025 ships
--                       in the same release). For one, the old guess decides:
--                       flagged only with no item created after it and its
--                       own counts and minimum; otherwise left as it is.
--   programme_completion_sweep
--                       _post/026's, its lapse pass the call above.
--
-- Unlocked, as before: an enrolment another writer holds is still checked, and
-- the record's own row lock and the flag-or-clear condition serialise two
-- commits checking it. Expand-only; idempotent (CREATE OR REPLACE). _post/025
-- and _post/026 are ledgered on existing databases, so they are left as they
-- were.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.completion_rule_requirements(p_enrolment uuid, p_rule uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  -- The items _post/025's completion_rule_status counts for her under this rule, the sessions only where held.
  SELECT jsonb_build_object(
           'phaseIds', coalesce(jsonb_agg(i.phase_id ORDER BY i.phase_id) FILTER (WHERE i.phase_id IS NOT NULL), '[]'::jsonb),
           'assignmentIds', coalesce(jsonb_agg(a.id ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL), '[]'::jsonb),
           'rttSessionIds', coalesce(jsonb_agg(ss.id ORDER BY ss.id) FILTER (WHERE ss.id IS NOT NULL), '[]'::jsonb))
    FROM public.programme_enrolments e
    JOIN public.completion_rule_items i ON i.rule_id = p_rule
    LEFT JOIN public.assignments a ON a.id = i.assignment_id AND (a.cohort_id IS NULL OR a.cohort_id = e.cohort_id)
    LEFT JOIN public.rtt_sessions ss ON ss.id = i.rtt_session_id AND ss.status <> 'cancelled' AND (ss.cohort_id IS NULL OR ss.cohort_id = e.cohort_id)
                                    AND (ss.status = 'held' OR (ss.status = 'scheduled' AND ss.scheduled_at < p_now))
   WHERE e.id = p_enrolment
$$;

CREATE OR REPLACE FUNCTION public.completion_requirements_status(p_enrolment uuid, p_phases uuid[], p_tasks uuid[], p_sessions uuid[], p_pct int)
RETURNS TABLE (sessions_required int, sessions_held int, sessions_attended int,
  phases_required int, phases_done int, tasks_required int, tasks_done int, met boolean)
LANGUAGE sql STABLE
AS $$
  -- Her own records over the items she was recorded on; "met" decided as _post/025 decides it for a rule.
  WITH r AS (
    SELECT e.id AS enrolment_id, e.programme_id, e.teacher_id
      FROM public.programme_enrolments e
     WHERE e.id = p_enrolment
  ), s AS (
    SELECT count(*)::int AS required,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.rtt_session_id = x.id AND a.status IN ('present', 'late')
                      AND (a.enrolment_id = r.enrolment_id
                           OR (r.programme_id = '00000000-0000-0000-0000-000000000101' AND a.teacher_id = r.teacher_id))))::int AS attended
      FROM r, (SELECT DISTINCT unnest(p_sessions) AS id) x
  ), ph AS (
    SELECT count(*)::int AS required,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.enrolment_phases ep
             WHERE ep.enrolment_id = r.enrolment_id AND ep.phase_id = x.id AND ep.status IN ('completed', 'exempt')))::int AS done
      FROM r, (SELECT DISTINCT unnest(p_phases) AS id) x
  ), tk AS (
    SELECT count(*)::int AS required,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.assignment_submissions sb JOIN public.assignments a ON a.id = sb.assignment_id
             WHERE sb.assignment_id = x.id AND sb.enrolment_id = r.enrolment_id
               AND (sb.status = 'approved' OR (sb.status = 'submitted' AND NOT a.requires_review))))::int AS done
      FROM r, (SELECT DISTINCT unnest(p_tasks) AS id) x
  )
  SELECT s.required, s.required, s.attended, ph.required, ph.done, tk.required, tk.done,
    ( ((p_pct > 0 AND s.required > 0) OR ph.required > 0 OR tk.required > 0)
      AND (p_pct = 0 OR (s.required > 0 AND s.attended * 100 >= p_pct * s.required))
      AND ph.done = ph.required
      AND tk.done = tk.required )
    FROM r, s, ph, tk
$$;

CREATE OR REPLACE FUNCTION public.programme_completion_lapse(p_enrolment uuid, p_rule uuid, p_met boolean, p_figures jsonb) RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  v_c record;
  v_was record;
  v_lapsed boolean;
  v_figures jsonb := p_figures;
BEGIN
  SELECT c.id, c.created_at, c.evidence, c.lapsed_at IS NOT NULL AS lapsed INTO v_c
    FROM public.enrolment_completions c
   WHERE c.enrolment_id = p_enrolment AND c.rule_id = p_rule AND c.method = 'auto' AND c.revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_met THEN
    -- Met as the rule is now: never lapsed, whatever it was recorded on.
    v_lapsed := false;
  ELSIF jsonb_typeof(v_c.evidence -> 'requirements') = 'object' THEN
    -- Not met as the rule is now: lapsed exactly when her own records no longer meet what it was recorded on.
    SELECT st.* INTO v_was
      FROM public.completion_requirements_status(p_enrolment,
             ARRAY(SELECT jsonb_array_elements_text(v_c.evidence #> '{requirements,phaseIds}'))::uuid[],
             ARRAY(SELECT jsonb_array_elements_text(v_c.evidence #> '{requirements,assignmentIds}'))::uuid[],
             ARRAY(SELECT jsonb_array_elements_text(v_c.evidence #> '{requirements,rttSessionIds}'))::uuid[],
             (v_c.evidence ->> 'minAttendancePct')::int) st;
    v_lapsed := NOT coalesce(v_was.met, true);
    v_figures := jsonb_build_object(
      'sessions', jsonb_build_object('required', v_was.sessions_required, 'held', v_was.sessions_held, 'attended', v_was.sessions_attended),
      'phases', jsonb_build_object('required', v_was.phases_required, 'done', v_was.phases_done),
      'tasks', jsonb_build_object('required', v_was.tasks_required, 'done', v_was.tasks_done),
      'minAttendancePct', (v_c.evidence ->> 'minAttendancePct')::int);
  ELSIF NOT EXISTS (SELECT 1 FROM public.completion_rule_items i WHERE i.rule_id = p_rule AND i.created_at > v_c.created_at)
        AND (v_c.evidence #>> '{sessions,required}')::int IS NOT DISTINCT FROM (p_figures #>> '{sessions,required}')::int
        AND (v_c.evidence #>> '{phases,required}')::int IS NOT DISTINCT FROM (p_figures #>> '{phases,required}')::int
        AND (v_c.evidence #>> '{tasks,required}')::int IS NOT DISTINCT FROM (p_figures #>> '{tasks,required}')::int
        AND (v_c.evidence ->> 'minAttendancePct')::int IS NOT DISTINCT FROM (p_figures ->> 'minAttendancePct')::int THEN
    -- A record from before requirements were kept, under a rule that looks unchanged since.
    v_lapsed := true;
  ELSE
    -- A record from before requirements were kept, under a rule that changed: what it was made under is not known.
    v_lapsed := v_c.lapsed;
  END IF;

  UPDATE public.enrolment_completions c
     SET lapsed_at = CASE WHEN v_lapsed THEN now() END, updated_at = now()
   WHERE c.id = v_c.id AND c.revoked_at IS NULL AND (c.lapsed_at IS NOT NULL) <> v_lapsed;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, metadata)
  VALUES (CASE WHEN v_lapsed THEN 'programme_enrolment.completion_lapsed' ELSE 'programme_enrolment.completion_restored' END,
          'programme_enrolment', p_enrolment::text, jsonb_build_object('ruleId', p_rule, 'figures', v_figures));
  RETURN true;
END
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
  -- Never waits for the enrolment (see _post/025's header). Not locked: gone, or another writer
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

  -- Cycle rules first; a closing rule that completes the enrolment ends recording. What counted
  -- for her is read in the same statement (snapshot) as the figures, so a record keeps exactly what it was met by.
  FOR v_st IN
    SELECT s.rule_id, s.met, s.sessions_required, s.sessions_held, s.sessions_attended,
           s.phases_required, s.phases_done, s.tasks_required, s.tasks_done,
           cr.closes_enrolment, cr.min_attendance_pct,
           public.completion_rule_requirements(p_enrolment, s.rule_id, now()) AS requirements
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
    IF p_check_lapse THEN
      PERFORM public.programme_completion_lapse(p_enrolment, v_st.rule_id, v_st.met, v_figures);
    END IF;

    CONTINUE WHEN NOT v_locked OR NOT v_st.met OR v_status <> 'active' OR v_own_admin;
    -- Once per rule: a record of any kind, live or revoked, means it is never recorded automatically again.
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.enrolment_completions c
                           WHERE c.enrolment_id = p_enrolment AND c.rule_id = v_st.rule_id);
    INSERT INTO public.enrolment_completions (enrolment_id, programme_id, rule_id, method, closed_enrolment, evidence)
    VALUES (p_enrolment, v_e.programme_id, v_st.rule_id, 'auto', v_st.closes_enrolment,
            v_figures || jsonb_build_object('requirements', v_st.requirements))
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

CREATE OR REPLACE FUNCTION public.programme_completion_sweep(p_cohort uuid DEFAULT NULL, p_rule uuid DEFAULT NULL) RETURNS int
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid;
  v_c record;
  v_st record;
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

  -- Every live automatic completion of an active rule in scope, the enrolment in any status
  -- (a closing rule's are completed), checked as a write checks it (L-14).
  FOR v_c IN
    SELECT c.enrolment_id, c.rule_id
      FROM public.enrolment_completions c
      JOIN public.completion_rules cr ON cr.id = c.rule_id AND cr.active
      JOIN public.programme_enrolments e ON e.id = c.enrolment_id
     WHERE c.method = 'auto' AND c.revoked_at IS NULL
       AND (p_cohort IS NULL OR e.cohort_id = p_cohort)
       AND (p_rule IS NULL OR c.rule_id = p_rule)
     ORDER BY c.enrolment_id, c.rule_id
  LOOP
    BEGIN
      SELECT s.met, s.sessions_required, s.sessions_held, s.sessions_attended,
             s.phases_required, s.phases_done, s.tasks_required, s.tasks_done, cr.min_attendance_pct
        INTO v_st
        FROM public.completion_rule_status(ARRAY[v_c.enrolment_id], now()) s
        JOIN public.completion_rules cr ON cr.id = s.rule_id
       WHERE s.rule_id = v_c.rule_id;
      -- The rule no longer applies to her (another cohort).
      CONTINUE WHEN NOT FOUND;
      PERFORM public.programme_completion_lapse(v_c.enrolment_id, v_c.rule_id, v_st.met, jsonb_build_object(
        'sessions', jsonb_build_object('required', v_st.sessions_required, 'held', v_st.sessions_held, 'attended', v_st.sessions_attended),
        'phases', jsonb_build_object('required', v_st.phases_required, 'done', v_st.phases_done),
        'tasks', jsonb_build_object('required', v_st.tasks_required, 'done', v_st.tasks_done),
        'minAttendancePct', v_st.min_attendance_pct));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[completion] enrolment % not evaluated: %', v_c.enrolment_id, SQLERRM;
    END;
  END LOOP;
  RETURN v_recorded;
END
$$;

REVOKE EXECUTE ON FUNCTION public.completion_rule_requirements(uuid, uuid, timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.completion_requirements_status(uuid, uuid[], uuid[], uuid[], int) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_completion_lapse(uuid, uuid, boolean, jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.apply_programme_completion(uuid, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_completion_sweep(uuid, uuid) FROM PUBLIC;

-- Self-check: apply records what counted for her; both callers use the one lapse check and set no
-- lapse themselves; the check judges a record over what it was recorded on, by her own records
-- alone (nothing about a session or a cohort is read again); no figures for no enrolment; and
-- PUBLIC may run none of the five.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc
                  WHERE oid = 'public.apply_programme_completion(uuid, boolean)'::regprocedure
                    AND prosrc LIKE '%public.completion_rule_requirements(p_enrolment, s.rule_id, now()) AS requirements%'
                    AND prosrc LIKE '%jsonb_build_object(''requirements'', v_st.requirements)%') THEN
    RAISE EXCEPTION '[_post/027] a completion is recorded without the requirements it was met by';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE oid IN ('public.apply_programme_completion(uuid, boolean)'::regprocedure,
                            'public.programme_completion_sweep(uuid, uuid)'::regprocedure)
                AND (prosrc NOT LIKE '%public.programme_completion_lapse(%' OR prosrc LIKE '%lapsed_at%')) THEN
    RAISE EXCEPTION '[_post/027] a completion lapse is decided outside programme_completion_lapse';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc
                  WHERE oid = 'public.programme_completion_lapse(uuid, uuid, boolean, jsonb)'::regprocedure
                    AND prosrc LIKE '%public.completion_requirements_status(%' AND prosrc LIKE '%{requirements,rttSessionIds}%') THEN
    RAISE EXCEPTION '[_post/027] the lapse check does not judge a record over what it was recorded on';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE oid = 'public.completion_requirements_status(uuid, uuid[], uuid[], uuid[], int)'::regprocedure
                AND (prosrc LIKE '%rtt_sessions%' OR prosrc LIKE '%cohort_id%' OR prosrc LIKE '%completion_rule%')) THEN
    RAISE EXCEPTION '[_post/027] a recorded completion is judged by more than her own records';
  END IF;
  IF EXISTS (SELECT 1 FROM public.completion_requirements_status(NULL, '{}', '{}', '{}', 0)) THEN
    RAISE EXCEPTION '[_post/027] completion_requirements_status answered for no enrolment';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.oid IN ('public.completion_rule_requirements(uuid, uuid, timestamptz)'::regprocedure,
                              'public.completion_requirements_status(uuid, uuid[], uuid[], uuid[], int)'::regprocedure,
                              'public.programme_completion_lapse(uuid, uuid, boolean, jsonb)'::regprocedure,
                              'public.apply_programme_completion(uuid, boolean)'::regprocedure,
                              'public.programme_completion_sweep(uuid, uuid)'::regprocedure)
                AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))) THEN
    RAISE EXCEPTION '[_post/027] PUBLIC may run a completion function';
  END IF;
  RAISE NOTICE '[_post/027] a completion lapse is judged over what it was recorded on, by her own records alone';
END $$;
