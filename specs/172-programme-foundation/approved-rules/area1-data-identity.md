# Area 1: data, identity and access continuity (A, B, C, M)

Baseline read: `feat/programme-foundation` in `D:/GML/wt-docs`. HEAD is 6af2239. It differs from c95b60a only in `decisions.md`, which now records AP-A to AP-M. Also read: `integration/redesign-programmes` (`D:/GML/gml-integration`, acf44b8) and `task/bq-20-proposed` (`D:/GML/wt-bq20`, 16d0d4b on top of 1480b50). I changed nothing in any worktree. The trial merges used legacy `git merge-tree` with output to stdout only.

Numbering. Two numbers are assigned at merge: the numbered migration (written `00NN` below; 0051 if this area merges first, but area 2 also wants 0051) and the `_post` file (written `0PP`; 023 if first). The governance test numbers are also assigned at merge (area 2 takes 186).

---

## Summary of decisions

| Req | Decision |
|---|---|
| A | A trigger on `teachers` enrols every writer's new active teacher in RTT-ALL (`source 'auto'`). Deactivating a teacher withdraws her open RTT enrolment. Reactivating her reopens only an enrolment that rule closed. A repeatable SQL function runs the backfill: active teachers are enrolled; inactive teachers with real RTT records get `withdrawn`; nobody else gets a row; no teacher row is ever changed. A BEFORE DELETE trigger removes the system-made, record-less enrolment, so a mistaken teacher row can still be deleted. One numbered migration widens the `source` CHECK. |
| B | No new table. A teacher sees her place's subjects **plus every subject she has started** (own lesson or reading ticks, quiz attempts or submissions, SCORM attempts, present/late webinar marks, teach-back videos). This is one change in `rttScope`, so every RTT surface follows: /rtt, the subject page, the tick, the quiz runner, history and result, SCORM launch, commit and content, uploads, WhatsApp, quick find and the dashboard count. It is auditable three ways: a "Learning kept from earlier postings" card on the postings page, `keptSubjectIds` in the transfer's audit row, and the evidence rows themselves. |
| C | Rebase the three BQ-20 commits; they merge without textual conflicts. Then three corrections. (1) The ASCEND grant is an **active participant profile**, not an open enrolment, so a participant who has completed keeps her record. (2) A `member` login whose every responsibility has ended is locked. A login that never held one, or holds a future role, is not. (3) One throwing `effectiveRole()` is shared by `auth()`, sign-in and the WhatsApp sender lookup. My programmes requires an active profile. |
| M | A teacher's plan with `approval_status = 'draft'` is visible to its author only. This covers every surface: the Repository, quick find, /teaching/plans/[id] for admins, the lesson named on session pages, the admin data tables (a new `rowScope` hook), CSV export and import, and the FK pickers and labels. Programme outlines (owner NULL) are unchanged. Session drafts stay as they are, but their hint text is corrected so it no longer promises privacy. |

---

## A. RTT enrolment backfill, enrol-on-insert, deactivation and reactivation

### A.1 Current behaviour (evidence)

- `0045_programme_spine.sql:7-8`: "Enrolment rows for existing teachers are NOT created here: that backfill waits for the owner's answer (BQ-02/03)".
- `0045:61`: `programme_enrolments_source_check` allows only `('manual','import','backfill')`.
- `0045:68`: `programme_enrolments_cohort_teacher_uq` is UNIQUE(cohort, teacher) over **all** statuses, so one teacher has at most one RTT-ALL row ever.
- `0045:69`: one open enrolment per teacher per programme.
- `schema/enrolments.ts:46-48`: the drizzle copy of those rules. `ENROLMENT_SOURCES` is at `:18`.
- Teacher writers, none of which enrols:
  - grid and CSV: `admin/entities/teachers.ts`, through `actorTransaction`, which sets `app.actor_id` (`admin/actor-transaction.ts:15-19`);
  - account approval: `lib/approvals/account-requests.ts:381`, with `setActor` at `:338`;
  - `seed.ts:134` (10 teachers);
  - 21 behaviour-test files with raw `INSERT INTO teachers`, plus `_rtt-world.ts`, `_admin-fixture.ts` and the N-1 image.
- Demo: `seed_demo.ts:180-181` enrols four teachers by hand. E2E `05-admin.spec.ts:238` (integration only) asserts RTT active enrolments `toBe(4)`.
- `tasks.md` F2-05 is BLOCKED (BQ-02/03). The catalog check has no RTT-enrolment invariant (`catalog-check.ts:144-168`).
- `teachers.active` toggles (grid/CSV) have no effect on enrolments. `programme_enrolments.teacher_id` is `ON DELETE RESTRICT` (`0045:65`), so one auto-made enrolment would block deleting the teacher. That would break the grid delete, every test cleanup that deletes teachers, and the N-1 baseline tests that `scripts/upgrade-check.sh:52-54` runs on the upgraded schema.
- The pattern to copy is `_post/018_teacher_postings.sql`: AFTER trigger on `teachers`, `app.actor_id`, `LOCK TABLE teachers IN SHARE ROW EXCLUSIVE MODE`, backfill guarded by NOT EXISTS, and a self-check DO block.

### A.2 Smallest complete change

**Numbered migration `00NN_enrolment_source_auto.sql`** (drizzle-generated from the schema change, with its snapshot and journal):
```sql
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "programme_enrolments" DROP CONSTRAINT "programme_enrolments_source_check";--> statement-breakpoint
ALTER TABLE "programme_enrolments" ADD CONSTRAINT "programme_enrolments_source_check"
  CHECK ("programme_enrolments"."source" IN ('manual', 'import', 'backfill', 'auto'));
```
- `schema/enrolments.ts`: `ENROLMENT_SOURCES = ["manual","import","backfill","auto"]` and the CHECK text.
- The change only widens the rule; no row changes. The table is new in this release, so production has no rows to scan.

**`_post/0PP_rtt_enrolment.sql`** (ledgered; one transaction, per `migrate.ts:58-62`):
```sql
SET LOCAL lock_timeout = '5s';

-- What counts as having taken part in RTT (AP-A "real evidence"): RTT-phase activity
-- and the classroom records plan D.5 calls RTT by definition. Not pairings,
-- class links, joined_phase or current_phase_id (typed by admins, not evidence).
CREATE OR REPLACE FUNCTION public.teacher_has_rtt_evidence(p_teacher uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.teacher_id = p_teacher AND a.status IN ('present','late'))
      OR EXISTS (SELECT 1 FROM public.observation_cycles c WHERE c.teacher_id = p_teacher)
      OR EXISTS (SELECT 1 FROM public.sessions s WHERE s.teacher_id = p_teacher)
      OR EXISTS (SELECT 1 FROM public.course_outlines o WHERE o.owner_teacher_id = p_teacher)
      OR EXISTS (SELECT 1 FROM public.assessments x WHERE x.teacher_id = p_teacher)
      OR EXISTS (SELECT 1 FROM public.teachers t WHERE t.id = p_teacher AND t.user_id IS NOT NULL AND (
            EXISTS (SELECT 1 FROM public.rtt_progress p WHERE p.user_id = t.user_id)
         OR EXISTS (SELECT 1 FROM public.quiz_attempts qa JOIN public.quizzes q ON q.id = qa.quiz_id
                     WHERE qa.user_id = t.user_id AND q.rtt_subject_id IS NOT NULL)
         OR EXISTS (SELECT 1 FROM public.quiz_submissions qs JOIN public.quizzes q ON q.id = qs.quiz_id
                     WHERE qs.user_id = t.user_id AND q.rtt_subject_id IS NOT NULL)
         OR EXISTS (SELECT 1 FROM public.scorm_attempts sa WHERE sa.user_id = t.user_id)
         OR EXISTS (SELECT 1 FROM public.video_submissions v WHERE v.submitted_by_user_id = t.user_id
                     AND v.context_type IN ('teach_back','observation_cycle','classroom_session'))))
$$;

-- Enrol-on-insert, withdraw-on-deactivate, reopen-on-reactivate. RTT-ALL always.
CREATE OR REPLACE FUNCTION public.teachers_rtt_enrolment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rtt constant uuid := '00000000-0000-0000-0000-000000000101';
  rtt_all constant uuid := '00000000-0000-0000-0000-000000000201';
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  actor uuid := nullif(current_setting('app.actor_id', true), '')::uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.active IS NOT DISTINCT FROM OLD.active THEN RETURN NULL; END IF;
  IF NOT NEW.active THEN
    IF TG_OP = 'UPDATE' THEN
      UPDATE public.programme_enrolments
         SET status = 'withdrawn', ended_on = greatest(enrolled_on, today),
             status_reason = 'Teacher record deactivated', status_changed_at = now(),
             status_changed_by_user_id = actor, updated_at = now()
       WHERE teacher_id = NEW.id AND programme_id = rtt AND status IN ('active','paused');
    END IF;
    RETURN NULL;  -- inserted inactive: never took part, no enrolment
  END IF;
  IF EXISTS (SELECT 1 FROM public.programme_enrolments WHERE teacher_id = NEW.id AND programme_id = rtt
              AND status IN ('active','paused')) THEN RETURN NULL; END IF;
  -- Reactivated: reopen the latest enrolment the system closed (this rule or the backfill).
  UPDATE public.programme_enrolments
     SET status = 'active', ended_on = NULL, status_reason = 'Teacher record reactivated',
         status_changed_at = now(), status_changed_by_user_id = actor, updated_at = now()
   WHERE id = (SELECT id FROM public.programme_enrolments
                WHERE teacher_id = NEW.id AND programme_id = rtt AND status = 'withdrawn'
                  AND status_reason IN ('Teacher record deactivated', 'Teacher record inactive at the RTT backfill')
                ORDER BY ended_on DESC NULLS LAST, created_at DESC LIMIT 1);
  IF FOUND THEN RETURN NULL; END IF;
  -- An admin-closed RTT enrolment (completed, withdrawn by hand) stays as she left it.
  IF NOT EXISTS (SELECT 1 FROM public.programme_enrolments WHERE teacher_id = NEW.id AND programme_id = rtt) THEN
    INSERT INTO public.programme_enrolments (programme_id, cohort_id, teacher_id, status, source,
                                             status_changed_at, status_changed_by_user_id)
    VALUES (rtt, rtt_all, NEW.id, 'active', 'auto', now(), actor);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS teachers_rtt_enrolment ON public.teachers;
CREATE TRIGGER teachers_rtt_enrolment AFTER INSERT OR UPDATE OF active ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.teachers_rtt_enrolment();

-- A teacher row deleted (a mistaken row): her enrolment goes with her only if the system
-- alone made and moved it and nothing hangs off it. Otherwise RESTRICT refuses, as today.
CREATE OR REPLACE FUNCTION public.teachers_drop_system_enrolment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.programme_enrolments e
   WHERE e.teacher_id = OLD.id AND e.programme_id = '00000000-0000-0000-0000-000000000101'
     AND e.source IN ('auto','backfill')
     AND (e.status = 'active' OR (e.status = 'withdrawn' AND e.status_reason IN
          ('Teacher record deactivated', 'Teacher record inactive at the RTT backfill')))
     AND NOT EXISTS (SELECT 1 FROM public.assignment_submissions s WHERE s.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.enrolment_phases p WHERE p.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.mentor_pairings m WHERE m.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.certifications c WHERE c.source_enrolment_id = e.id);
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS teachers_drop_system_enrolment ON public.teachers;
CREATE TRIGGER teachers_drop_system_enrolment BEFORE DELETE ON public.teachers
  FOR EACH ROW EXECUTE FUNCTION public.teachers_drop_system_enrolment();

-- The backfill, repeatable: an operator may run SELECT * FROM public.rtt_enrolment_backfill() again.
CREATE OR REPLACE FUNCTION public.rtt_enrolment_backfill()
RETURNS TABLE (closed bigint, enrolled bigint, withdrawn bigint, left_out bigint) LANGUAGE plpgsql AS $$
DECLARE
  rtt constant uuid := '00000000-0000-0000-0000-000000000101';
  rtt_all constant uuid := '00000000-0000-0000-0000-000000000201';
  today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  LOCK TABLE public.teachers IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.programme_enrolments IN SHARE ROW EXCLUSIVE MODE;
  UPDATE public.programme_enrolments e
     SET status = 'withdrawn', ended_on = greatest(e.enrolled_on, today), status_reason = 'Teacher record deactivated',
         status_changed_at = now(), updated_at = now()
    FROM public.teachers t
   WHERE t.id = e.teacher_id AND NOT t.active AND e.programme_id = rtt AND e.status IN ('active','paused');
  GET DIAGNOSTICS closed = ROW_COUNT;
  INSERT INTO public.programme_enrolments (programme_id, cohort_id, teacher_id, status, enrolled_on, source, status_changed_at)
  SELECT rtt, rtt_all, t.id, 'active', least((t.created_at AT TIME ZONE 'Asia/Kolkata')::date, today), 'backfill', now()
    FROM public.teachers t
   WHERE t.active AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = rtt);
  GET DIAGNOSTICS enrolled = ROW_COUNT;
  INSERT INTO public.programme_enrolments (programme_id, cohort_id, teacher_id, status, enrolled_on, ended_on,
                                           status_reason, source, status_changed_at)
  SELECT rtt, rtt_all, t.id, 'withdrawn', x.since, greatest(x.since, least((t.updated_at AT TIME ZONE 'Asia/Kolkata')::date, today)),
         'Teacher record inactive at the RTT backfill', 'backfill', now()
    FROM public.teachers t
   CROSS JOIN LATERAL (SELECT least((t.created_at AT TIME ZONE 'Asia/Kolkata')::date, today) AS since) x
   WHERE NOT t.active AND public.teacher_has_rtt_evidence(t.id)
     AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = rtt);
  GET DIAGNOSTICS withdrawn = ROW_COUNT;
  SELECT count(*) INTO left_out FROM public.teachers t
   WHERE NOT t.active AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e WHERE e.teacher_id = t.id AND e.programme_id = rtt);
  RETURN NEXT;
END $$;

REVOKE EXECUTE ON FUNCTION public.teacher_has_rtt_evidence(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.teachers_rtt_enrolment() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.teachers_drop_system_enrolment() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rtt_enrolment_backfill() FROM PUBLIC;

DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.rtt_enrolment_backfill();
  RAISE NOTICE '[_post/0PP] RTT enrolment: % open enrolments of inactive teachers closed, % active teachers enrolled, % inactive teachers with RTT records recorded as withdrawn, % inactive teachers with no RTT record left without one',
    r.closed, r.enrolled, r.withdrawn, r.left_out;
END $$;

DO $$ BEGIN   -- self-check
  IF EXISTS (SELECT 1 FROM public.teachers t WHERE t.active AND NOT EXISTS (SELECT 1 FROM public.programme_enrolments e
              WHERE e.teacher_id = t.id AND e.programme_id = '00000000-0000-0000-0000-000000000101')) THEN
    RAISE EXCEPTION 'rtt enrolment: an active teacher has no RTT enrolment';
  END IF;
  IF EXISTS (SELECT 1 FROM public.programme_enrolments e JOIN public.teachers t ON t.id = e.teacher_id
              WHERE NOT t.active AND e.programme_id = '00000000-0000-0000-0000-000000000101' AND e.status IN ('active','paused')) THEN
    RAISE EXCEPTION 'rtt enrolment: an inactive teacher has an open RTT enrolment';
  END IF;
END $$;
```

Notes for the implementer:
- **Trigger order.** The triggers are created before the backfill runs, inside the same transaction. A teacher written in the gap is either enrolled by the trigger (and then skipped by NOT EXISTS) or blocked by the lock.
- **Locks.** The `SHARE ROW EXCLUSIVE` locks conflict with row writes, not with the `ROW SHARE` taken by FK key-share checks, so a concurrent grid enrolment insert cannot deadlock the backfill. `lock_timeout` bounds the wait.
- **Constants.** The `status_reason` constants are data in English, the primary language. They are the only marker of "closed by the system". Keep them in one TS constant pair as well (`lib/programmes/rtt-enrolment.ts`) for tests.
- **Intake cohorts.** The trigger always targets RTT-ALL; if GML later adds intakes, admins move enrolments. The trigger also skips any teacher who already has an RTT enrolment in any cohort.

**`packages/db/scripts/catalog-check.ts`:**
- Under `shapes`, add `rttBackfillPreview`. It is read-only and runs on production before the release (it is the dry run): `{ activeTeachers, activeWithRttEnrolment, inactiveWithEvidence, inactiveWithoutEvidence }`. Use `0` for the enrolment counts when `programme_enrolments` is absent.
- The evidence predicate is the same SQL as `teacher_has_rtt_evidence`, with `t` as the teacher alias. Put it in a new tiny module, `packages/db/scripts/rtt-evidence-sql.ts`, because `catalog-check.ts` runs `main()` when imported and so cannot be shared directly. A test asserts that the module and the function agree.
- Under `invariants`, add `activeTeachersWithoutRttEnrolment` and `inactiveTeachersWithOpenRttEnrolment`. Both are null until `programme_enrolments` exists and exit 1 when above 0.
- Update `catalog-expected.json` with `--write-expected`: numberedApplied +1, and the new `_post` file added to postApplied.

**App:**
- `admin/entities/programme-enrolments.ts`, `enrolmentRules`: one more rule. An open (active or paused) enrolment of an **inactive** teacher in an `rtt` programme is refused, with the message `validation.enrolmentTeacherInactive` on `teacherId`. The grid and CSV both run `validate`.
- The form's `source` enum follows `ENROLMENT_SOURCES`, so `auto` gets a choice label.
- `teachersEntity` is unchanged (decision A10).

**UI:** no new page. RTT-ALL now lists every teacher on the cohort page and in reports. The data table shows `source` = "added automatically with the teacher". The integration branch's Home Programmes panel shows the RTT figure, which becomes the active-teacher count.

**i18n (en, hi, bo; same ICU arguments):**
- `adminData.entities.programme-enrolments.choices.source.auto`: "added automatically with the teacher".
- `adminData.validation.enrolmentTeacherInactive`: "This teacher's record is inactive, so she cannot have an open RTT enrolment. Reactivate the teacher first; her enrolment then reopens by itself."

### A.3 Authorization, privacy and bypasses

- Every teacher writer reaches the trigger: grid, CSV, account approval, seed, tests, raw SQL and the N-1 image. No app path can skip it.
- Manual RTT enrolment through the grid or CSV is still allowed. It is redundant for active teachers (it is refused by `validation.oneOpenEnrolment` because the auto row is open) and now refused for inactive ones.
- The backfill function is owner-only (`REVOKE EXECUTE FROM PUBLIC`; the app connects as owner, D.7).
- No personal data is added. Enrolments show nothing new to non-admins.

### A.4 Tests

- **New `tests/behaviour/rtt-enrolment-backfill.test.ts`** (committed rows, own tag). It builds a production-shaped world:
  - active teachers with and without a login;
  - one active teacher with a manually **withdrawn** RTT enrolment, and one with a completed one;
  - inactive teachers with each evidence kind: present mark, absent-only mark, cycle, classroom session, plan, assessment, lesson tick, RTT quiz attempt, curriculum-only quiz, SCORM attempt, teach-back video, mentee-quarterly video only, pairing only;
  - an inactive teacher with no records;
  - an inactive teacher with an open hand-made RTT enrolment.

  It asserts:
  1. `rtt_enrolment_backfill()` gives exact per-teacher outcomes. Absent-only, curriculum-only, mentee-only and pairing-only get **no** row. `enrolled_on` is the created-at date (IST). The withdrawn `ended_on` is no earlier than `enrolled_on`. No `teachers` row changes: compare `active` and `updated_at` before and after.
  2. A second call returns all zeros, with no duplicates.
  3. A teacher inserted active gets `source 'auto'`, `enrolled_on` today and `status_changed_by` = `app.actor_id`. One inserted inactive gets nothing.
  4. Deactivating gives withdrawn with the constant reason. Reactivating reopens the same row (same id; attempts and marks intact). A teacher whose RTT enrolment an admin withdrew by hand is **not** reopened. A teacher with no RTT row gets an `auto` row.
  5. Deleting a teacher with only an untouched auto enrolment works. With an attempt on her enrolment, or a completed status, the delete is refused (RESTRICT).
  6. Concurrency: a teacher insert in a second connection during an open backfill transaction waits, then is enrolled once.
  7. `rtt-evidence-sql.ts` and `teacher_has_rtt_evidence` agree for every teacher of the world.
  8. Grid and CSV: an open RTT enrolment of an inactive teacher is refused in en, hi and bo (through the real server action and `importCsv`).
- **`tests/behaviour/catalog-check.test.ts`**: the new invariants are 0 on a migrated database, and above 0 after a raw-SQL breakage, which is rolled back.
- **`tests/behaviour/_admin-fixture.ts`**: `row("teachers", …)` also registers `DELETE FROM programme_enrolments WHERE teacher_id = $1`, which runs before the teacher's own delete. This covers status-changed auto rows that the BEFORE DELETE trigger keeps.
- **Existing tests that break, and the fix** (use the auto row: `SELECT id FROM programme_enrolments WHERE teacher_id=$1 AND cohort_id=RTT_ALL`):
  - `admin-programme-enrolments.test.ts:516,588,671` (explicit RTT-ALL insert; unique violation). Also any case there that enrols a fresh teacher in RTT through the grid; it now meets `oneOpenEnrolment`.
  - `teacher-participation.test.ts:31`, `training-delivery-rules.test.ts:208`, `programme-reports.test.ts:106`.
  - `seed-after-purge.test.ts`: the purge's enrolment count now includes auto rows (`purge_demo_data.ts:353`); re-baseline the expected counts.
  - `_rtt-world.ts:236` and any other world that deletes teachers after changing `active`: delete the teacher's enrolments first.
  - Integration only: `dashboard-programmes.test.ts:358-395`. Its RTT figure now changes whenever any concurrent file inserts a teacher. Read the raw count before and after the panel, assert `before ≤ panel ≤ after`, or test RTT with a district filter, as `programme-reports.test.ts:338-340` already does.
  - Run the whole suite. Any test that counts RTT-ALL globally has the same race.
- **`scripts/upgrade-check.sh origin/main`** must pass. The baseline seed's 10 teachers are backfilled. Step 5's N-1 tests (`access-control`, `admin-entities`, `teaching-sessions`, …) delete teachers, which relies on `teachers_drop_system_enrolment`. The `fingerprint --compare` step is unaffected, because `teachers` rows are not touched.
- **E2E** (integration, task T10):
  - `seed_demo.ts:180-181`: drop the manual RTT `enrol` loop. Keep the 200-day history with `UPDATE programme_enrolments SET enrolled_on = day(-200) WHERE teacher_id = ANY(...) AND cohort_id = RTT_ALL`.
  - `05-admin.spec.ts:238`: `toBe(4)` becomes `toBe(10)`, the active seeded teachers. Assert it against a constant exported from `support.ts` with a comment.
  - `04-rtt` and `06`: unchanged.

### A.5 Risks, concurrency, upgrade safety, rollback floor

- **Production run.** `programme_enrolments` ships empty with spec 172, so the backfill creates one row per active teacher, plus withdrawn rows for inactive teachers who took part. Run `catalog-check` (`rttBackfillPreview`) on production first (IT, P0-06), then rehearse on a restored dump (P0-02). Freeze CSV imports (runbook). `lock_timeout` 5 s makes a blocked backfill fail the migration instead of queueing writes.
- **Assumed dates.** `enrolled_on` = the teacher's `created_at`. The withdrawn `ended_on` = her last `updated_at`. Both are assumptions; the reason text says so. Plan D.5 attributes classroom records to a cohort by the enrolment date window, so `created_at` keeps her history inside it.
- **Performance.**
  - The evidence function runs once per inactive teacher (indexed EXISTS). The trigger costs one EXISTS plus at most one write per teacher insert or active flip, so a CSV of N teachers does N small inserts.
  - The RTT-ALL cohort page (`cohorts/[id]/page.tsx:54`, `cohortProgress`) is unpaginated and will list the whole roster. Measure on a production-size dump; paging is out of this area's scope.
- **Test-suite blast radius.** RTT-ALL is shared by every concurrently running test file (see A.4).
- **Rollback floor.**
  - Images only; the database is never rolled back. Ship `00NN` in the same release as 0045. An image that knows 0045 but not `'auto'` would show auto rows with a `source` its form enum lacks, so editing one in that image's grid is refused (no data change).
  - Undoing the backfill is a manual, audited data fix, possible only while nothing hangs off the rows: `DELETE … WHERE source IN ('backfill','auto') AND <no records>`. Write it in `release-runbook.md`; do not run it automatically.

### A.6 Decisions

- **A1.** Eligible means every **active** `teachers` row (`teachers` is the RTT roster, plan D.1).
- **A2.** Evidence means present or late RTT marks, own RTT learning records (ticks, RTT-subject quiz attempts or submissions, SCORM), classroom records (cycles, sessions, plans, assessments) and own teach-back, observation or classroom videos. Absent-only marks, pairings, class links and admin-typed phase fields do not count. This is the conservative reading of "do not invent".
- **A3.** The backfill skips any teacher with **any** RTT enrolment, in any status or cohort. This respects an admin's earlier withdrawal or completion.
- **A4.** Deactivation sets `withdrawn`, not `paused`. Reactivation reopens only a system-closed row. An admin-closed row stays closed: the admin decides, nothing is reactivated automatically.
- **A5.** New source value `auto`, so a trigger row is never confused with the one-time backfill.
- **A6.** On teacher delete, only a system-made, system-moved, record-less row goes with her. A completed outcome or any record keeps the RESTRICT.
- **A7.** RTT-ALL is always the target. A cohort with status `closed` is not checked; GML has no RTT intakes.
- **A8.** No per-trigger audit row. The enrolment carries reason, actor and time. The teacher change is audited by the grid, as today. The backfill prints its counts in the migrate log and leaves `source='backfill'` rows.
- **A9.** The grid refuses an open RTT enrolment for an inactive teacher, which keeps the second invariant true for app writers.
- **A10.** `teachersEntity` does not get `auditInTransaction`. It would change teacher-CSV audit volume, and nobody asked for that.

---

## B. Transfer learning continuity

### B.1 Current behaviour (evidence)

- `lib/rtt/scope.ts:115-136`. A teacher's `subjectWhere` is `and(active, subjectsIn(place))`, where `place` is her **current** school's zone and district (`:117-133`). Nothing else widens it.
- That one predicate drives every RTT surface:
  - `/rtt` (`rtt/page.tsx:56-57`);
  - the subject page (`rtt/subject/[id]/page.tsx:112-116`) and the progress tick (`actions.ts:57-61`);
  - the quiz runner GET and submit (`quizzes/[slug]/page.tsx:94, 311` through `quiz-scope.ts:23-33`), history (`history/page.tsx:133`) and result (`result/[submissionId]/page.tsx:128`);
  - SCORM launch, commit and content (`lib/scorm/store.ts:74-77, 93`; `api/scorm/attempts/[id]/route.ts:62`);
  - async and sync pages, `/rtt/progress` (`:88-89`), uploads (`uploads/context.ts:159-163, 452-458`), WhatsApp teach-back (`webhooks/whatsapp/route.ts:779-783`), quick find (`api/quickfind/route.ts:212, 424`) and the open-assessment list (`lib/rtt/assessments.ts:103-105`).
- So after a transfer, an old-zone subject vanishes:
  - **a runner already open cannot submit** (`page.tsx:94` redirects to `?error=not_found`), and the answers are lost;
  - a SCORM commit 404s;
  - history stays readable but offers no retake (`history/page.tsx:133`).
- The features doc journey 2, step 4, states this: "Kargil-only subjects disappear, even unfinished ones".
- Postings: `lib/teachers/postings.ts:116-151` (`transferTeacher`), `:158-170` (`correctCurrentSchool`), and `_post/018` (grid and CSV school edits). The audit is `postings/actions.ts:75-96` (no learning information).
- `tasks.md` RT-08 is BLOCKED (BQ-09); AP-B changes the answer.

### B.2 Smallest complete change

No schema change. All of it goes in **`lib/rtt/scope.ts`**:
```ts
/** RTT subjects she has started. Each write path records this evidence only on a subject
 *  she was shown at the time (scope-checked), so this never reaches content she was never given. */
export function startedSubjects(userId: string, teacherId: string): SQL {
  return sql`(
    SELECT m.rtt_subject_id FROM rtt_progress p JOIN rtt_lessons l ON l.id = p.rtt_lesson_id
      JOIN rtt_modules m ON m.id = l.rtt_module_id WHERE p.user_id = ${userId}
    UNION SELECT r.rtt_subject_id FROM rtt_progress p JOIN rtt_readings r ON r.id = p.rtt_reading_id WHERE p.user_id = ${userId}
    UNION SELECT q.rtt_subject_id FROM quiz_attempts a JOIN quizzes q ON q.id = a.quiz_id
      WHERE a.user_id = ${userId} AND q.rtt_subject_id IS NOT NULL
    UNION SELECT q.rtt_subject_id FROM quiz_submissions s JOIN quizzes q ON q.id = s.quiz_id
      WHERE s.user_id = ${userId} AND q.rtt_subject_id IS NOT NULL
    UNION SELECT k.rtt_subject_id FROM scorm_attempts sa JOIN scorm_packages k ON k.id = sa.package_id WHERE sa.user_id = ${userId}
    UNION SELECT rs.rtt_subject_id FROM rtt_attendance ra JOIN rtt_sessions rs ON rs.id = ra.rtt_session_id
      WHERE ra.teacher_id = ${teacherId} AND ra.status IN ('present','late') AND rs.rtt_subject_id IS NOT NULL
    UNION SELECT v.context_id FROM video_submissions v
      WHERE v.submitted_by_user_id = ${userId} AND v.context_type = 'teach_back' AND v.context_id IS NOT NULL)`;
}
```
(Write it with drizzle table references, as the file does elsewhere.)

- **Teacher branch of `rttScope`.** Select `teachers.id` into `home`. Then:
  `subjectWhere: and(active, or(subjectsIn(place), inArray(rttSubjects.id, startedSubjects(actor.id, home.id))))`.
  Add `teacherId` to `RttScope` (null for staff).
  The `active` filter still applies: a retired subject stays hidden. The staff branch, the member branch and `teachersIn` are unchanged.
- **`keptRttSubjects(db, teacherId)`.** Returns `{ id, name, firstAt }[]`: active subjects in `startedSubjects` that are **not** in her current place. It needs `NOT coalesce((subjectsIn(place)), false)`. The coalesce is required: `zone_id IN (…)` is NULL for a district-only subject, and a bare NOT would drop it. This is the audit list. It costs one query, run only where shown.
- **`postings/actions.ts` `transferAction`.** Inside the same transaction, after `transferTeacher`, add `keptSubjectIds: (await keptRttSubjects(tx, teacherId)).map((s) => s.id)` to the audit metadata. `correctAction` gets the same.
- **`admin/teachers/[id]/postings/page.tsx`.** Add a card, "Learning kept from earlier postings", listing `keptRttSubjects` (name, and the first activity date), or nothing when the list is empty. The page is identical on both branches.
- **`rtt/page.tsx`.** On a subject card, show a chip "Started at an earlier school" when `scope.teacherId` and the id is in `keptRttSubjects`. That is one extra query, on /rtt only. The page differs on integration (styling only): add the chip on both branches with that branch's chip class.
- No change is needed in `quiz-scope.ts`, `scorm/store.ts`, the actions, uploads or WhatsApp; they all read `subjectWhere`.

**i18n (en, hi, bo):**
- `rtt.hub.keptSubject`: "Started at an earlier school".
- `admin.teacherPostings.kept.title`: "Learning kept from earlier postings".
- `admin.teacherPostings.kept.intro`: "Subjects she started before moving stay open so she can finish them. New subjects follow her current school."
- `admin.teacherPostings.kept.item`: "{subject} · started {date}" (`date` is a preformatted string, so it uses the same argument type in all three languages).

### B.3 Authorization and privacy

- **Narrowness.** The exception is per subject, and only for subjects with her own evidence.
  - Content newly assigned to her old place, and old-place subjects she never touched, stay hidden ("current school decides").
  - Evidence can only be created through writes that already check `rttScope`: the tick (`actions.ts:57-61`), the quiz GET before it opens an attempt (`page.tsx:311`), SCORM launch and commit (`packageForViewer`), teach-back upload (`uploads/context.ts:159`) and WhatsApp (`refusalFor`, which never sets `context_id` when it refuses). Attendance marks are written by trainers and admins.
  - So the rule widens nothing a teacher could reach by herself. W3-21 (`quiz-rtt-scope.test.ts:134-150`) keeps proving that a direct POST on an out-of-place quiz is refused and creates no attempt.
- **Every write and read path** listed in B.1 inherits the rule, because they all use `subjectWhere`. There is no separate bypass to close.
- **Staff views do not change.** Place filters (`teachersIn`) still use the current school. A carried subject's progress shows in the whole-programme staff view.
- **Kept logins.** A `member` (BQ-20) gets `DENY_ALL` before the teacher branch runs, so an inactive teacher keeps nothing, even with evidence.

### B.4 Tests

- **New `tests/behaviour/rtt-transfer-continuity.test.ts`.** It uses `_rtt-world` (zone Z, then a school in district D2 zone Y), the real pages and server actions, and `transferTeacher`. It then repeats the key cases through the grid school edit (trigger path) and `correctCurrentSchool`.
  1. **Before.** An untouched Z-only subject: hidden after the transfer (/rtt, subject page 404, runner 404). A subject added to Z after the transfer: hidden. A Y subject: shown.
  2. **Started (lesson tick).** Shown with the chip. The subject page renders, and ticking a second lesson works.
  3. **During a quiz.** The runner is opened at Z, then the transfer, then submit: exactly one submission, the attempt is closed, `quiz_attempts` count is 1, and the result page renders.
  4. **After a quiz.** A submitted quiz: history lists it; a retake is offered while attempts remain. The retake makes one new attempt (2 in total, no duplicate), and `maxAttempts` is still enforced.
  5. **SCORM.** An attempt at Z, then the transfer: `packageForViewer` returns the package, `commitAttempt` applies, and a content file is served. A package on an untouched Z subject returns 404.
  6. **Webinar marks.** A present mark carries the subject; an absent-only mark does not.
  7. **Retired.** A started subject switched off is hidden.
  8. **Kept login.** As a kept member: nothing is kept.
  9. **Audit.** The postings page lists exactly the kept subjects, and the transfer audit row has `keptSubjectIds`.
  10. **Staff.** The staff place filter is unchanged.
- **Existing tests:** `rtt-place.test.ts`, `quiz-rtt-scope.test.ts`, `scorm-store.test.ts` and `teacher-transfer.test.ts` should stay green, because none starts a subject and then transfers. Run them.
- **E2E** (integration; T10):
  - Seed one Drass-zone subject with a webinar, and mark Fatima (GMS Drass, no login) present. In `04-rtt.spec.ts:248` (Fatima's transfer), after the transfer the postings page lists that subject under the new card.
  - No other seeded teacher login is in Drass zone (`seed.ts:103-131`). Still check the admin's /rtt subject counts in 04 and 06 and update them.

### B.5 Risks

- **Per-request cost.** One UNION subquery (indexed by user and by teacher) inside every teacher's RTT predicate.
- **No expiry.** A subject started long ago stays open indefinitely, which is accepted as the requirement's reading.
- **Correction.** A correction (`correctCurrentSchool`) also keeps subjects started at the wrongly recorded place (decision B4).
- **Admin marks.** An admin mark on an out-of-place session extends access. That is an admin act.
- **Rollback.** Code only. An older image hides carried subjects again; the records stay intact.

### B.6 Decisions

- **B1.** A derived rule rather than a stored "carry-over" table. Equivalent narrowness, no backfill, and every writer is covered (including grid and CSV school edits). Auditable through the postings card, the transfer audit metadata and the evidence rows.
- **B2.** The unit is the subject: its lessons, readings, quizzes, SCORM and webinars, so that it can actually be finished.
- **B3.** Evidence is her own activity plus present or late marks; absent or excused marks do not count.
- **B4.** No expiry, and correction keeps started work; it is harmless learning content.
- **B5.** Staff reports keep current-school attribution (BQ-08 is not reopened).

---

## C. One login, many responsibilities (BQ-20 integration)

### C.1 Current behaviour (evidence)

- `auth.ts:218-241` (`actorStatus`) returns null whenever `role='teacher'` with an inactive `teachers` row, or `role='mentor'` with an inactive `mentors` row. That locks the whole login, Training included. `signInRecord` (`auth.ts:248-265`) does the same at sign-in.
- `member` logins are never locked by data: a trainer whose only role was revoked keeps a login (Home, Inbox, Settings).
- The WhatsApp sender (`webhooks/whatsapp/route.ts:723-743`) uses `users.role` and ignores both record states. An inactive teacher's clip is still checked against `rttScope` and `cycleVisibility` as a teacher's.
- `guards.tsx:16-19` (`actorIsParticipant`) and `programmes/participant.ts:25-51` (`myParticipant`) ignore `ascend_participants.active`.
- `task/bq-20-proposed` (16d0d4b) holds three commits:

  - **dcedc13.** A kept login when a live grant remains; active filters in `teacherIdFor` (`lib/visibility.ts:53`), `rttScope` (`:129`), `attendanceOf` and `progressBySubject` (`lib/rtt/progress.ts:89,158,163`), and `/forms` pairings (`forms/page.tsx:414,422`).
  - **48aabdb.** A kept login is `member`, not her stored role (a kept mentor otherwise held `STAFF_ROLES`). `ownEnrolmentWhere` requires active records (`lib/assignments.ts:31-32`). The `dashboard.viewed` audit metadata gets `recordInactive`, and the governance pattern in `test_127` is relaxed.
  - **16d0d4b.** The proxy asks `actorStatus` for teacher and mentor tokens on role-limited prefixes (`proxy.ts`). `hasLiveGrant` requires an active ASCEND profile. The WhatsApp gap is noted (not built) in `decisions.md`.
  - **New tests:** `role-deactivation-live-grants`, `proxy-kept-login` and `ui-nav-inactive-record`, plus additions to `assignments` and `proxy-role-matrix`.

- **Trial merges.**
  - Onto feat (6af2239): **no conflicts**. `auth.ts`, `decisions.md` and `assignments.test.ts` merge automatically.
  - Onto integration (acf44b8): **one** import-line conflict in `lib/training/access.ts` (integration added `RTT_PROGRAMME_ID`; take the union). The integration `dashboard/page.tsx` hunk merges.
- **Semantic check of the 53 feat commits since 1480b50** (SEC-3/4/6/7, DB-1..9, FLOW-*):
  - None reads a teacher or mentor record for a teacher-only surface without going through either the role or the functions BQ-20 already filters. `completion.ts:89` and `training/attendance.ts:134` read `user_id` to refuse self-review; that must stay unfiltered.
  - `ea9ebed` changed `signInWithPassword`'s return next to `signInRecord`; that is not a conflict.

### C.2 Smallest complete change

**Step 1: rebase** dcedc13, 48aabdb and 16d0d4b onto feat, unchanged, and run the full suites.

**Step 2: three corrections** (one new commit).

`lib/training/access.ts`: replace `hasLiveGrant` with
```ts
/** A programme role not over: not revoked, not past valid_to; an indigenous trainer's certification not revoked or expired. Live today or starting later. */
const roleNotOver = and(isNull(programmeStaff.revokedAt), or(isNull(programmeStaff.validTo), gte(programmeStaff.validTo, today)),
  or(sql`${programmeStaff.staffRole} <> 'indigenous_trainer'`,
     sql`EXISTS (SELECT 1 FROM ${certifications} c WHERE c.id = ${programmeStaff.certificationId}
                  AND c.revoked_at IS NULL AND (c.valid_until IS NULL OR c.valid_until >= ${today}))`));
/** Requirement C: "active" -- a role not over, or an active ASCEND participant profile on this login;
 *  "ended" -- she held one and none stands; "none" -- she never held one (a new login). One query. */
export async function grantState(db: Db, userId: string): Promise<"active" | "ended" | "none">
```

`auth.ts`: split the read from the cache.
```ts
/** The login's effective role now, or null when it is locked. Throws on a failed read (callers decide). */
export async function effectiveRole(id: string): Promise<{ role: RoleName; recordInactive: boolean } | null> {
  // users ⟕ teachers ⟕ mentors, as today; null for missing / inactive / deleted / unknown role
  const closed = ownRecordInactive(row);                     // BQ-20 helper
  if (!closed && row.role !== "member") return { role: row.role, recordInactive: false };
  const grants = await grantState(db, id);
  if (closed) return grants === "active" ? { role: "member", recordInactive: true } : null;
  return grants === "ended" ? null : { role: "member", recordInactive: false };
}
export const actorStatus = cache(async (id: string) => { try { return await effectiveRole(id); } catch { return null; } });
// signInRecord: try { return (await effectiveRole(id)) ? "open" : "locked"; } catch { return "unknown"; }
```

`webhooks/whatsapp/route.ts` `resolveSender`: after the single match, add
`const status = await effectiveRole(row.id); return status ? { id: row.id, role: status.role } : null;`.
A failed read still propagates, so the webhook answers 500 and Meta redelivers (`:718-722`). Result:
- a kept member's clip is credited and attached to nothing (the existing member case);
- a locked login's clip is not credited and stays generic (admin and sender only).

`lib/guards.tsx` `actorIsParticipant` gets `AND active`. `programmes/participant.ts` `myParticipant` gets `eq(ascendParticipants.active, true)`. So a deactivated profile closes My programmes, and with it the participant pages and the consent hand-in offered there. `lib/documents.ts` `consentSubject` is unchanged: viewing her own document belongs to area G.

`decisions.md`: replace the BQ-20 WhatsApp paragraph (written as "not built") with one line on what was built. Area 2's design already assumes this BQ-20 step lands first; see its critical path.

**UI:** no new page or string. A locked login gets the existing sign-in "inactive" refusal. A kept login gets the member menu plus Training and My programmes from its grants, which BQ-20 already implements in the layout and /menu. Integration: the redesigned Sidebar, BottomTabs and /menu read the same `role` and `training`/`programmes` flags. Port `ui-nav-inactive-record.test.ts` to integration's markup (hrefs, not classes).

### C.3 Authorization rules (server-side) and bypasses closed

- Every page calls `auth()`, so a locked login is null and sent to `/login`. Every API calls `requireApiSession` or `requireApiRole`, so it answers 401.
- The proxy re-checks teacher and mentor tokens on legacy prefixes (16d0d4b). A kept login is `member` and gets 403 on `/teaching`, `/rtt`, `/repo`, `/quizzes`, `/scorm`, `/forms`, `/videos`, `/uploads`, `/observation` and `/mentorship`.
- Defence in depth: `teacherIdFor`, `rttScope`, `ownEnrolmentWhere` and the progress readers ignore an inactive record.
- `trainingContext` reads only live roles, so ending a role ends Training on the next request.
- WhatsApp follows the same rule (the last bypass).
- Session tokens cannot carry a stale role (ADR-07). Nothing is persisted on `users` (decision C4).
- Self-review rules (SEC-3, SEC-7) key on `user_id`, not on active records, and stay as they are.

### C.4 Tests

- **`role-deactivation-live-grants.test.ts`** (rebased, then extended; real `auth()` and pages):
  - **Teacher + trainer** (teacher row inactive): kept, `/training` works; `/teaching`, `/rtt` and a colleague's record are denied; sign-in is allowed.
  - **Teacher + indigenous trainer:** as above. Certification revoked → locked.
  - **Mentor + trainer:** kept, no staff view (as in 48aabdb).
  - **Teacher + ASCEND participant** (teacher row inactive, enrolment **completed**, profile active): kept, and My programmes shows Completed. Profile deactivated → locked. **This replaces** "an open ASCEND enrolment is a grant; once it is closed the login is locked".
  - **Member trainer:** role revoked → `auth()` null and sign-in refused as inactive; `valid_to` passed → locked; role starting next week → kept; a new member with no rows → kept.
  - **Member participant:** completed → kept; profile inactive → locked.
  - **Teacher whose trainer role is revoked:** still a teacher, Training is gone.
- **`whatsapp-sender.test.ts`:** a kept member is credited and attached to nothing (teach-back caption refused, audited). A locked teacher (inactive row, no grant) is uncredited and generic. An active teacher is unchanged.
- **`proxy-kept-login.test.ts`, `proxy-role-matrix.test.ts`:** unchanged, rebased.
- **`ui-nav-inactive-record.test.ts`:** rebased on feat; ported on integration.
- **Governance, new `test_1xx_effective_role.test.mjs`:** `resolveSender` calls `effectiveRole`; `whatsapp/route.ts` never returns `users.role` as the sender's role; `actorStatus` and `signInRecord` call `effectiveRole`.
- **E2E** (integration; T10):
  - `seed_demo.ts` gets a persona **dawa**: a teacher login, teacher row inactive, live RTT trainer role on one webinar.
  - `01-roles.spec.ts` NAV: `dawa` has `/training` and `/inbox`, and lacks `/teaching`, `/rtt`, `/repo`, `/admin`, `/programmes` and `/observation`.
  - `02-permissions.spec.ts`: dawa's `/teaching` and `/rtt` answer 403 and `/training` answers 200; and **nawang**, a member whose only role was revoked (`locked: true` in CAST, excluded from `support.ts` KEYS), is refused at sign-in with the inactive message.
  - RTT active enrolments stay 10, because both personas are inserted inactive or are members.

### C.5 Risks

- **Load.** Each request by a member, or by a teacher or mentor with an inactive record, makes one extra indexed query (cached per request). The proxy reads for teacher and mentor tokens only (16d0d4b).
- **Support.** The computed lock is invisible on `/admin/users` (decision C7). Support learns of it from the sign-in message.
- **New behaviour, needs a release-readiness line.** Revoking a member trainer's last role now locks her login. Production has no members yet (0044 is unreleased).
- **Rollback.** Code only. An older image reverts to the whole-login lock for inactive records and no member lock.

### C.6 Decisions

- **C1.** Keep BQ-20's "a kept login is `member`" (48aabdb's security fix).
- **C2.** The participant grant is an **active profile**, any enrolment status, not 16d0d4b's open enrolment. Otherwise the member lock would lock a member who has completed ASCEND, which contradicts journey 4 and E2E `03-ascend.spec.ts:465-485`. Ending it means deactivating the profile.
- **C3.** "Login deactivated when no active authorisation remains" applies to members as "every responsibility ended". A new login, or one with a future role, stays open so onboarding works (initial password, then must-change).
- **C4.** The lock is computed per request, never written to `users.active`. It undoes itself when a new grant is added.
- **C5.** A locked login on WhatsApp is no sender (uncredited), as `decisions.md` proposed.
- **C6.** My programmes needs an active profile. Own-consent viewing is left to area G.
- **C7.** No admin "locked: no live responsibility" chip; it was not asked for.

---

## M. Lesson-plan draft privacy (DF-01, BQ-31, AP-M)

### M.1 Current behaviour (evidence)

- The copy, used on both the plan and the session pages through `ApprovalPanel` (`teaching/_components/ui.tsx:167`; `:196` on integration): `teaching.json:228` says "A draft: only you can see and change it until you send it."
- The queries:
  - `lib/teaching/visibility.ts:99-104` (`outlinesWhere`) and `:138-142` (`mayOpenOutline`) return "everything" for `STAFF_ROLES` (admins, mentors, observers). So drafts appear in `/repo/outlines` (`outlines/page.tsx:59`), `/repo/outline/[id]` (`:60-61`; its lessons at `:70`), the counts on `/repo` (`page.tsx:146`), `/repo/subjects` (`:113`) and `/repo/subject/[id]` (`:94,151`), and quick find (`api/quickfind/route.ts:364`).
  - `/teaching/plans/[id]` (`page.tsx:136-139`) lets any approver open any plan, drafts included.
  - A session's lesson from a draft plan is named to staff on `/repo/session/[id]` (`:83-99`, notes at `:209-216`, outline link at `:310`) and to approvers on `/teaching/sessions/[id]` (`:91-93,161`).
  - The admin grids `course-outlines` and `outline-lessons` (`readRoles` at `:8`; `/admin` is admin-only by the proxy) list, edit and export drafts and their lesson content. FK labels and pickers name them (`admin/references.ts:134-139`).
- Approvals (`handlers/records.ts:91-120`) only ever show `pending` plans. `draft` is only the never-submitted state: written at `plans/actions.ts:94` and `:341`, and nothing returns a plan to it.

### M.2 Smallest complete change

- **`packages/db/src/schema/outlines.ts`.** Export `sharedOutline = or(isNull(courseOutlines.ownerTeacherId), ne(courseOutlines.approvalStatus, "draft"))!`. It means a programme outline, or a teacher's plan sent at least once. There is no DB change. It lives here so that client-bundled admin entities can import it: `row-form.tsx` is `"use client"` and imports the registry.
- **`lib/teaching/visibility.ts`.**
  - `outlinesWhere`: the staff branch returns `sharedOutline` (it was `undefined`). The teacher branch is unchanged (approved programme outlines, or her own plans).
  - `mayOpenOutline`: the staff branch returns `outline.ownerTeacherId == null || outline.approvalStatus !== "draft"`.
  - Update the header comment.
  - This automatically fixes `/repo/outlines`, `/repo/outline/[id]`, `/repo`, `/repo/subjects`, `/repo/subject/[id]` and quick find.
- **`teaching/plans/[id]/page.tsx:136-139`.** Add `if (!mine && plan.owner !== null && plan.state === "draft") notFound();`, so an approver never opens another teacher's draft.
- **`repo/session/[id]/page.tsx:83-99`.** After loading `outline`, if `!mayOpenOutline(scope, outline)`, set `lesson = outline = undefined` and show `t("sessions.lessonPrivate")`. This hides the title, objectives and outline link.
- **`teaching/sessions/[id]/page.tsx:85-115,161`.** Also select `outlineOwner` and `outlineState`. When `!mine && outlineOwner && outlineState === "draft"`, show the private sentence instead of `lessonFact`. The integration copy of this page differs (+44 lines), so make the same edit there.
- **Admin grid, new `rowScope?: SQL` on `AdminEntity`** (`admin/types.ts`): the rows this table shows and changes; other rows do not exist for it. Apply it at:
  - `admin/data/[entity]/page.tsx`: list `whereClauses` (`:355-379`), edit-row load (`:386-392`), locked-row load (`:589-593`);
  - `actions.ts`: update load (`:340-345`), delete load (`:418-423`), bulk delete (`:537-549`; ids outside the scope are not deleted);
  - `csv.ts`: duplicates (`:143-150`), export (`:218-222`), id lookup (`:357-363`; a hidden id then fails as a new row on the primary key), upsert (`:564-570`).
  - `course-outlines.ts`: `rowScope: sharedOutline`.
  - `outline-lessons.ts`: `rowScope: inArray(outlineLessons.outlineId, db.select({id}).from(courseOutlines).where(sharedOutline))`, written as a `sql` subquery.
  - `admin/references.ts`: `LabelSource.secret?: SQL`, meaning rows never named, not even as the current value. Apply it in `labelQuery` callers (`referenceOptions`, `withCurrentValues:441-476`, `referenceLabels:483-519`, `resolveReferenceNames:560+`). Set it for `course_outlines` (`sharedOutline`) and `outline_lessons` (the subquery). A session grid cell that points at a draft's lesson then shows the id.
  - The integration `page.tsx` differs by about 60 lines of styling; apply the same three `rowScope` lines there.
- **Copy (`teaching/_components/ui.tsx` `ApprovalPanel`).** Add a prop `draftHint` (default `approval.hint.draft`). The session page passes `approval.hint.draftShared`. Edit both branches.

**i18n (en, hi, bo):**
- `teaching.sessions.lessonPrivate`: "A lesson from the teacher's own plan, not yet sent for approval."
- `teaching.approval.hint.draftShared`: "A draft: only you can change it until you send it. Programme administrators, mentors and observers can already read it."

### M.3 Authorization and privacy; bypasses closed

- **Author.** Unchanged: she sees and edits her draft (`plans/actions.ts` owner checks).
- **Everyone else, admins included,** sees nothing of a teacher's unsent plan on any surface:
  - Repository lists, records and counts;
  - quick find (API);
  - the Teaching plan page;
  - the lesson named on session pages;
  - the data grid's list, edit, update, delete, bulk delete, CSV export, CSV import upsert, pickers and cell labels.
- **After the first submission** (pending, approved, changes requested, rejected), staff see it as before. Approvals are unchanged.
- **Unchanged:** mentoring and observation (sessions, cycles, pairings), programme outlines, `lessonChoices` and `lessonFits` (the author's own), and the approvals queue.
- The admin grid's `readRoles` keep listing teacher, mentor and observer. The proxy and `exportRolesFor` make the grid admin-only; that is not changed here.

### M.4 Tests

- **New `tests/behaviour/teaching-draft-privacy.test.ts`** (teacher A, draft PD with a lesson, and her session linked to that lesson):
  - A sees PD on `/teaching/plans`, `/teaching/plans/[PD]`, `/repo/outlines`, `/repo/outline/[PD]` and quick find.
  - Admin, mentor and observer:
    - `/repo/outlines` lacks PD;
    - `/repo/outline/[PD]` is 404;
    - the `/repo`, `/repo/subjects` and `/repo/subject/[id]` counts exclude PD;
    - quick find lacks it;
    - `/teaching/plans/[PD]` is 404 for the admin;
    - `/repo/session/[S]` has neither the lesson title nor the outline link, and shows the private sentence;
    - `/teaching/sessions/[S]` (admin) shows the private sentence.
  - A sends PD: it is visible to everyone, and in the queue. Changes requested: still visible. A programme outline still in draft (owner NULL) stays visible to staff, which is unchanged.
- **New `tests/behaviour/admin-draft-plans-grid.test.ts`** (real grid page, actions, `importCsv` and the export route):
  - the PD row and PD's lessons are absent from the list and the export;
  - `?edit=PD` shows no form;
  - update and delete by id are refused as not found;
  - bulk delete leaves PD;
  - a CSV row with PD's id is refused;
  - the picker lacks PD;
  - the sessions grid cell shows the id;
  - after submission, everything shows.
- **Existing tests (expected green):**
  - `repo-privacy-pages.test.ts:183`: staff see A's pending plan, B's approved plan and the programme draft; all unchanged.
  - `teaching-plans.test.ts:244-250`: the admin reads a returned plan; unchanged.
  - `teaching-sessions.test.ts:250-255` does not assert the lesson title.
  - Do **not** add PD to `_repo-privacy-world.ts`: it would shift the other files' counts. Create it inside the new test.
- **Governance, new `test_1xx_draft_plans.test.mjs`:**
  - every file under `apps/web/src/app` that reads `courseOutlines` or `outlineLessons` is in an allow-list, and each listed file imports `outlinesWhere`, `mayOpenOutline` or `sharedOutline`, or is an owner-only teacher page (`teaching/plans/actions.ts`, `teaching/plans/page.tsx`);
  - both admin entities declare `rowScope`.
- **E2E** (integration; T10):
  - `seed_demo.ts` gets a draft plan for tsering ("Fractions, Grade 4, Term 2", one lesson).
  - `02-permissions.spec.ts`: anjali's and the observer's `/repo/outlines` lack it; progadmin's `/teaching/plans/<id>` is 404; `/admin/data/course-outlines` lacks it.
  - `04-rtt.spec.ts`: tsering sees it, sends it, and progadmin then sees it in `/approvals`.
  - Check whether tsering's Teaching hub counts in `04-rtt.spec.ts:58-62` change (the plans count goes up by 1).

### M.5 Risks

- Admins lose sight of drafts in the data tables too, by design. A data fix on a draft needs SQL.
- The `rowScope` hook is generic: an entity that sets it must not rely on hidden rows elsewhere. Only these two entities set it.
- An image rollback re-exposes drafts to staff, a privacy regression. Note it in the runbook.

### M.6 Decisions

- **M1.** "Draft" means `approval_status = 'draft'`, which only a never-sent plan has. Edits after "changes requested" stay visible: the plan has been formally submitted.
- **M2.** Admins are included: the copy says "only you".
- **M3.** Programme outlines are not teacher drafts and are unchanged.
- **M4.** Session drafts are out of scope (AP-M names plans). They feed observation and mentoring reads (BQ-31 over-breadth, kept), so the copy is corrected instead of changing who reads them.
- **M5.** A session that uses a lesson from an unsent plan shows a sentence instead of the lesson.

---

## Integration-branch work (pages that differ there)

| File | Why |
|---|---|
| `lib/training/access.ts` | Import-line conflict (`RTT_PROGRAMME_ID`), then the `grantState` change |
| `dashboard/page.tsx` | BQ-20 `recordInactive` audit metadata hunk (merges automatically; verify that `test_127` passes) |
| Nav: `Sidebar`, `BottomTabs`, `MobileShell`, `menu/page.tsx`, `layout.tsx` | No code change expected; port `ui-nav-inactive-record.test.ts` |
| `rtt/page.tsx` | Kept-subject chip, in integration's chip styling |
| `teaching/sessions/[id]/page.tsx`, `teaching/_components/ui.tsx` | Draft lesson sentence, `draftHint` prop |
| `admin/data/[entity]/page.tsx` | `rowScope` in three reads |
| `tests/behaviour/dashboard-programmes.test.ts` | Race-safe RTT figure |
| `tests/e2e/01-06`, `support.ts`; `seed_demo.ts` (same on both branches) | Personas dawa and nawang, draft plan, Drass subject, RTT figure 10 |
| `docs/product/GML-CURRENT-FEATURES-AND-USER-JOURNEYS.md` (+ .docx/.pdf) | Journey 2 step 4; journey 7 step 4; the "Today versus requests" rows for enrolment, transfer, inactive trainer and drafts |

---

## Task breakdown

File ownership is exclusive except where a task is strictly sequenced after another. ⚠ marks files other areas also edit; their order is in the last column.

| Task | Model | Owns | Depends on | Acceptance |
|---|---|---|---|---|
| **T1** Rebase BQ-20 onto feat | **Opus** | `auth.ts`, `proxy.ts`, `lib/training/access.ts` ⚠, `lib/visibility.ts`, `lib/rtt/scope.ts` ⚠, `lib/rtt/progress.ts`, `lib/assignments.ts`, `dashboard/page.tsx`, `forms/page.tsx`, `decisions.md` ⚠, and the branch's tests (`role-deactivation-live-grants`, `proxy-kept-login`, `ui-nav-inactive-record`, `assignments`, `proxy-role-matrix`, `_server-actions.ts`, `test_127`) | — (lands before area 2 T2-01, which edits `access.ts` and `guards.tsx`) | The full behaviour and governance suites, typecheck and lint pass on feat; the merge shows no conflicts |
| **T2** C corrections + WhatsApp | **Opus** | `auth.ts`, `lib/training/access.ts` ⚠, `webhooks/whatsapp/route.ts`, `lib/guards.tsx` ⚠, `lib/programmes/participant.ts`, `role-deactivation-live-grants.test.ts`, `whatsapp-sender.test.ts`, `test_1xx_effective_role.test.mjs`, `decisions.md` | T1; before area 2 T2-01 and T2-02 | The C.4 cases pass; `proxy-kept-login`, `proxy-role-matrix`, `member-role`, `programmes-participant` and the whatsapp-* suites pass |
| **T3** A schema, `_post`, catalog | **Opus** | `migrations/00NN_enrolment_source_auto.sql`, `meta/00NN_snapshot.json`, `meta/_journal.json` ⚠ (numbered at merge), `schema/enrolments.ts`, `_post/0PP_rtt_enrolment.sql`, `scripts/catalog-check.ts`, `scripts/rtt-evidence-sql.ts`, `catalog-expected.json` ⚠, `lib/programmes/rtt-enrolment.ts` (reason constants), `rtt-enrolment-backfill.test.ts`, `catalog-check.test.ts`, `_admin-fixture.ts` | — (independent of T1/T2) | The new test (A.4 items 1-7) passes; `upgrade-check.sh origin/main` passes; migrate twice is a no-op; catalog-check shows a manifest match and invariants at 0; `test_182` passes |
| **T4** A test fallout | Sonnet | `admin-programme-enrolments.test.ts`, `teacher-participation.test.ts`, `training-delivery-rules.test.ts`, `programme-reports.test.ts`, `seed-after-purge.test.ts`, `_rtt-world.ts`, and any other file the suite run flags (named in the PR) | T3 | Behaviour suite green three times in a row (concurrency flakes) |
| **T5** A app rule + i18n | Sonnet | `admin/entities/programme-enrolments.ts`, `i18n/{en,hi,bo}/adminData.json` ⚠ (area H and I may edit; sequence), new `admin-rtt-enrolment-rules.test.ts` | T3 (T4 if run in parallel touches no same file) | A.4 item 8; `i18n-bundles` passes; the hi and bo ICU arguments match en |
| **T6** B continuity | **Opus** | `lib/rtt/scope.ts` ⚠ (area F edits the non-teacher branch for trainers' RTT material; sequence after T6 or before, never in parallel), `admin/teachers/[id]/postings/actions.ts`, `.../postings/page.tsx`, `rtt/page.tsx` (feat), `i18n/{en,hi,bo}/admin.json`, `i18n/{en,hi,bo}/rtt.json` ⚠ (area 2 T2-02 owns it first: run after it), new `rtt-transfer-continuity.test.ts` | T1 (`scope.ts`) | The B.4 cases pass; `rtt-place`, `quiz-rtt-scope`, `scorm-*`, `teacher-transfer` and `teacher-postings` pass |
| **T7** M pages + copy | **Opus** | `schema/outlines.ts`, `lib/teaching/visibility.ts`, `teaching/plans/[id]/page.tsx`, `teaching/sessions/[id]/page.tsx` (feat), `repo/session/[id]/page.tsx`, `teaching/_components/ui.tsx` (feat), `i18n/{en,hi,bo}/teaching.json`, new `teaching-draft-privacy.test.ts` | — | The M.4 page cases pass; `repo-privacy-*`, `teaching-plans` and `teaching-sessions` pass |
| **T8** M admin grid `rowScope` | **Opus** | `admin/types.ts`, `admin/references.ts`, `admin/entities/course-outlines.ts`, `admin/entities/outline-lessons.ts`, `admin/data/[entity]/page.tsx` (feat), `.../actions.ts`, `.../csv.ts` ⚠ (area I's bulk onboarding edits CSV paths: sequence), new `admin-draft-plans-grid.test.ts`, `test_1xx_draft_plans.test.mjs` | T7 (`sharedOutline`) | M.4 grid cases; `admin-*` and `admin-csv-*` suites pass |
| **T9** Integration port | Sonnet (Opus review) | Integration branch only: the merge commit, `lib/training/access.ts` conflict, `rtt/page.tsx`, `teaching/sessions/[id]/page.tsx`, `teaching/_components/ui.tsx`, `admin/data/[entity]/page.tsx`, `ui-nav-inactive-record.test.ts`, `dashboard-programmes.test.ts` | T1-T8 merged into feat | All behaviour and governance suites pass on integration |
| **T10** Seed + E2E | Sonnet | `seed_demo.ts` ⚠ (every area: one owner per round), `tests/e2e/support.ts`, `01-roles`, `02-permissions`, `04-rtt`, `05-admin` (and `06` if counts move), `docs/demo/RUNBOOK.md`, `DEMO-SCRIPT.md` | T9 | E2E 01-06 pass twice from `scripts/demo/up.sh --reset` |
| **T11** Docs and ledger | Sonnet | `release-readiness.md` (behaviour changes: auto enrolment, the lock rules, drafts; rollback notes), `release-runbook.md` (preview, backfill undo SQL, CSV freeze), `tasks.md` (F2-05, RT-08, DF-01, BQ-20 rows), `readiness-report.md`, `test-evidence.md`, `docs/product/*` (integration) | T10 | The docs name commits and tests; nothing is described as released |

Critical path: T1 → T2 → (area 2 starts) · T3 → T4/T5 · T1 → T6 · T7 → T8 · all → T9 → T10 → T11.

## Biggest risks (all areas here)

1. **Auto-enrolment touches every teacher write and every test that creates teachers.** Without the BEFORE DELETE trigger and the fixture change, cleanups leak, and the N-1 baseline tests in `upgrade-check` fail. Any test that counts RTT-ALL globally becomes racy.
2. **The production backfill** depends on assumed dates (`created_at` and `updated_at`) and on the evidence definition. Run the catalog preview and the staging rehearsal from a production dump first; undoing it is a manual data fix.
3. **The member lock is new behaviour.** Revoking a trainer's last role locks her login. It is computed, so admins see no flag.
4. **B's safety rests on the invariant that evidence is only written through scope-checked paths.** Any future write path that records RTT activity without `rttScope` would widen access.
5. **Contention over shared files** with areas 2, F, G, H and I (`access.ts`, `guards.tsx`, `scope.ts`, `rtt.json`, `adminData.json`, `csv.ts`, `seed_demo.ts`, migration and `_post` numbers). It needs strict ordering at merge.
