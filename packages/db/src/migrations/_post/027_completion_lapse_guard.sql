-- spec 172 SX-SQL (gate-9 finding completion#0): a changed rule flags nobody
-- completed under the old one, at her next write either.
--
-- _post/025's apply_programme_completion(p, true), which every write to her
-- evidence runs at its commit, flagged a live automatic completion lapsed
-- whenever the rule AS IT IS NOW was not met. A rule is changed while it is off
-- (an item added, the minimum attendance raised, a listed session cancelled),
-- so everyone completed under the old version was flagged at the next write to
-- any of her evidence, even a phase the rule does not list or a mark corrected
-- from present to late: a false "requirements no longer met" warning beside a
-- Revoke form, and a false completion_lapsed audit row. _post/026's sweep
-- checks only under the recorded requirements, so it never cleared that flag.
-- That breaks area 3 decision 6: changing a rule never flags people completed
-- under the old one.
--
-- So the lapse check is now one function, and both callers use it:
--
--   programme_completion_lapse(enrolment, rule, met, figures)
--                       her live automatic completion of that rule, when not
--                       met, is flagged lapsed only under the requirements it
--                       was recorded on: no item added to the rule since the
--                       record, and the same required sessions, phases and
--                       tasks and the same minimum attendance as its
--                       evidence. Met again clears the flag under any
--                       requirements. Either change writes _post/025's audit
--                       row (completion_lapsed or completion_restored, no
--                       user, {ruleId, figures}). Returns whether it changed it.
--   apply_programme_completion
--                       _post/025's, unchanged except that its lapse check is
--                       the call above (same signature: an older image calls
--                       it as before).
--   programme_completion_sweep
--                       _post/026's, unchanged except that its lapse pass is
--                       the call above. It used to skip a changed rule's
--                       records altogether, so a flag the rule as it is now
--                       no longer warrants waited for her next write to clear;
--                       now the sweep clears it as that write would.
--
-- Unlocked, as before: an enrolment another writer holds is still checked, and
-- the record's own row lock and the flag-or-clear condition serialise two
-- commits checking it. Expand-only; idempotent (CREATE OR REPLACE). _post/025
-- and _post/026 are ledgered on existing databases, so they are left as they
-- were.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.programme_completion_lapse(p_enrolment uuid, p_rule uuid, p_met boolean, p_figures jsonb) RETURNS boolean
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE public.enrolment_completions c
     SET lapsed_at = CASE WHEN p_met THEN NULL ELSE now() END, updated_at = now()
   WHERE c.enrolment_id = p_enrolment AND c.rule_id = p_rule AND c.method = 'auto' AND c.revoked_at IS NULL
     AND ((p_met AND c.lapsed_at IS NOT NULL)
          OR (NOT p_met AND c.lapsed_at IS NULL
              -- Only under the requirements it was recorded on (area 3 decision 6). A rule is changed
              -- only while it is off (the grid locks an active one): then an item was added after the
              -- record, or the counts or the minimum attendance its evidence kept differ.
              AND NOT EXISTS (SELECT 1 FROM public.completion_rule_items i WHERE i.rule_id = c.rule_id AND i.created_at > c.created_at)
              AND (c.evidence #>> '{sessions,required}')::int IS NOT DISTINCT FROM (p_figures #>> '{sessions,required}')::int
              AND (c.evidence #>> '{phases,required}')::int IS NOT DISTINCT FROM (p_figures #>> '{phases,required}')::int
              AND (c.evidence #>> '{tasks,required}')::int IS NOT DISTINCT FROM (p_figures #>> '{tasks,required}')::int
              AND (c.evidence ->> 'minAttendancePct')::int IS NOT DISTINCT FROM (p_figures ->> 'minAttendancePct')::int));
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, metadata)
  VALUES (CASE WHEN p_met THEN 'programme_enrolment.completion_restored' ELSE 'programme_enrolment.completion_lapsed' END,
          'programme_enrolment', p_enrolment::text, jsonb_build_object('ruleId', p_rule, 'figures', p_figures));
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
    IF p_check_lapse THEN
      PERFORM public.programme_completion_lapse(p_enrolment, v_st.rule_id, v_st.met, v_figures);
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

REVOKE EXECUTE ON FUNCTION public.programme_completion_lapse(uuid, uuid, boolean, jsonb) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.apply_programme_completion(uuid, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.programme_completion_sweep(uuid, uuid) FROM PUBLIC;

-- Self-check: both callers use the one lapse check and set no lapse themselves, the check
-- flags only under the recorded requirements, and PUBLIC may run none of the three.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE oid IN ('public.apply_programme_completion(uuid, boolean)'::regprocedure,
                            'public.programme_completion_sweep(uuid, uuid)'::regprocedure)
                AND (prosrc NOT LIKE '%public.programme_completion_lapse(%' OR prosrc LIKE '%lapsed_at%')) THEN
    RAISE EXCEPTION '[_post/027] a completion lapse is decided outside programme_completion_lapse';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc
                  WHERE oid = 'public.programme_completion_lapse(uuid, uuid, boolean, jsonb)'::regprocedure
                    AND prosrc LIKE '%i.created_at > c.created_at%' AND prosrc LIKE '%minAttendancePct%') THEN
    RAISE EXCEPTION '[_post/027] the lapse check flags a record under a changed rule';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.oid IN ('public.programme_completion_lapse(uuid, uuid, boolean, jsonb)'::regprocedure,
                              'public.apply_programme_completion(uuid, boolean)'::regprocedure,
                              'public.programme_completion_sweep(uuid, uuid)'::regprocedure)
                AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))) THEN
    RAISE EXCEPTION '[_post/027] PUBLIC may run a completion function';
  END IF;
  RAISE NOTICE '[_post/027] a completion lapse is flagged only under the requirements it was recorded on';
END $$;
