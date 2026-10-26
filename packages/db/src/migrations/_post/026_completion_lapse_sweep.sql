-- spec 172 AP-J, L-14: a lapse that no write could see is flagged within a day.
--
-- _post/025 flags a lapse at the commit of the correction that causes it. It
-- cannot see a completion another transaction has written and not committed:
-- when the sweep, an activation or another writer holds an enrolment and
-- records her completion from evidence that a correction then voids, and the
-- correction commits first, the correction's check finds no record to flag.
-- The record then commits, met by evidence that no longer holds, and nothing
-- else looks at it again.
--
-- So programme_completion_sweep, after recording what is met, also checks every
-- live automatic completion in its scope against its rule, the enrolment in any
-- status (a closing rule's are completed): not met is flagged lapsed, met again
-- is cleared, with the same audit rows as _post/025. The nightly worker runs it
-- unnarrowed, so a lost lapse is flagged by the next night; the cohort page's
-- "Check completion now" and turning a rule on run it narrowed.
--
-- Only under the requirements it was recorded on: a changed rule flags nobody
-- completed under the old one (area 3 decision 6). A rule is changed only while
-- it is off (the grid locks an active one), and then its items were added after
-- the record, or the counts or the minimum attendance the record kept differ.
-- Unlocked, as _post/025's lapse check: an enrolment another writer holds is
-- still checked; the record's own row lock serialises two checks of it.
--
-- Expand-only: the same function and signature, so an older image calls it as
-- before. Idempotent: CREATE OR REPLACE.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.programme_completion_sweep(p_cohort uuid DEFAULT NULL, p_rule uuid DEFAULT NULL) RETURNS int
LANGUAGE plpgsql
AS $$
DECLARE
  v_id uuid;
  v_c record;
  v_st record;
  v_figures jsonb;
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

  -- Every live automatic completion of an active rule in scope, unless an item was added since.
  FOR v_c IN
    SELECT c.id, c.enrolment_id, c.rule_id, c.evidence
      FROM public.enrolment_completions c
      JOIN public.completion_rules cr ON cr.id = c.rule_id AND cr.active
      JOIN public.programme_enrolments e ON e.id = c.enrolment_id
     WHERE c.method = 'auto' AND c.revoked_at IS NULL
       AND (p_cohort IS NULL OR e.cohort_id = p_cohort)
       AND (p_rule IS NULL OR c.rule_id = p_rule)
       AND NOT EXISTS (SELECT 1 FROM public.completion_rule_items i WHERE i.rule_id = c.rule_id AND i.created_at > c.created_at)
     ORDER BY c.enrolment_id, c.rule_id
  LOOP
    BEGIN
      SELECT s.met, s.sessions_required, s.sessions_held, s.sessions_attended,
             s.phases_required, s.phases_done, s.tasks_required, s.tasks_done, cr.min_attendance_pct
        INTO v_st
        FROM public.completion_rule_status(ARRAY[v_c.enrolment_id], now()) s
        JOIN public.completion_rules cr ON cr.id = s.rule_id
       WHERE s.rule_id = v_c.rule_id;
      -- The rule no longer applies to her (another cohort), or its requirements are not the recorded ones.
      CONTINUE WHEN NOT FOUND
        OR (v_c.evidence #>> '{sessions,required}')::int IS DISTINCT FROM v_st.sessions_required
        OR (v_c.evidence #>> '{phases,required}')::int IS DISTINCT FROM v_st.phases_required
        OR (v_c.evidence #>> '{tasks,required}')::int IS DISTINCT FROM v_st.tasks_required
        OR (v_c.evidence ->> 'minAttendancePct')::int IS DISTINCT FROM v_st.min_attendance_pct;
      v_figures := jsonb_build_object(
        'sessions', jsonb_build_object('required', v_st.sessions_required, 'held', v_st.sessions_held, 'attended', v_st.sessions_attended),
        'phases', jsonb_build_object('required', v_st.phases_required, 'done', v_st.phases_done),
        'tasks', jsonb_build_object('required', v_st.tasks_required, 'done', v_st.tasks_done),
        'minAttendancePct', v_st.min_attendance_pct);
      UPDATE public.enrolment_completions c
         SET lapsed_at = CASE WHEN v_st.met THEN NULL ELSE now() END, updated_at = now()
       WHERE c.id = v_c.id AND c.revoked_at IS NULL
         AND ((v_st.met AND c.lapsed_at IS NOT NULL) OR (NOT v_st.met AND c.lapsed_at IS NULL));
      IF FOUND THEN
        INSERT INTO public.audit_log (action, entity_type, entity_id, metadata)
        VALUES (CASE WHEN v_st.met THEN 'programme_enrolment.completion_restored' ELSE 'programme_enrolment.completion_lapsed' END,
                'programme_enrolment', v_c.enrolment_id::text, jsonb_build_object('ruleId', v_c.rule_id, 'figures', v_figures));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[completion] enrolment % not evaluated: %', v_c.enrolment_id, SQLERRM;
    END;
  END LOOP;
  RETURN v_recorded;
END
$$;

REVOKE EXECUTE ON FUNCTION public.programme_completion_sweep(uuid, uuid) FROM PUBLIC;

-- Self-check: the sweep checks lapses, and PUBLIC may not run it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc
                  WHERE oid = 'public.programme_completion_sweep(uuid, uuid)'::regprocedure
                    AND prosrc LIKE '%programme_enrolment.completion_lapsed%') THEN
    RAISE EXCEPTION '[_post/026] the completion sweep does not check lapses';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.oid = 'public.programme_completion_sweep(uuid, uuid)'::regprocedure
                AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))) THEN
    RAISE EXCEPTION '[_post/026] PUBLIC may run the completion sweep';
  END IF;
  RAISE NOTICE '[_post/026] the completion sweep checks lapses';
END $$;
