// The RTT "real evidence" predicate (spec 172 AP-A, plan 7.1 item 2), with `t`
// as the teachers alias: the body of public.teacher_has_rtt_evidence in
// _post/024, word for word. catalog-check.ts uses it for rttBackfillPreview on
// a database that has no such function yet (production before the release); it
// cannot import the migration, and catalog-check.ts runs main() when imported,
// so the shared text lives here. rtt-enrolment-backfill.test.ts checks that the
// two agree for every teacher of its world.
export const RTT_EVIDENCE_SQL = `(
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
  )`;
