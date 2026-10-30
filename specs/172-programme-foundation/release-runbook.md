# Release runbook 172 (P0-10)

For IT and DevOps. One page per schema release R1–R7 of spec 172; the same steps every time. The approved-rules release (0051 and `_post/023` to `_post/028`, with the every-deploy lane `_post/always/002` now covering every app function) adds its own steps, below the general ones. Commands come from `README-deploy.md` (§4 Upgrading, §7 backup and restore) and `quickstart.md`.

**This is a draft for IT review.** Nothing in spec 172 is pushed, merged or deployed. No step here may run against production until the Phase 0 gates in `release-readiness.md` are closed, above all P0-01 (what a merge to `main` deploys) and P0-02 (a real staging).

## The rules

1. **The database is never rolled back.** `scripts/rollback.sh` swaps images only. Migrations are forward-only. If a migration itself is wrong, the only way back is §7's restore, which loses everything written since the backup.
2. **A merge to `main` is a deploy** (today via the Jenkins job, per DevOps R-1). Merge only inside the release window, with the steps below done first.
3. **Staging first.** Every schema release is rehearsed on staging from a restored production dump before production.
4. **One schema release at a time.** Do not batch R2–R7 into one deploy.
5. **The RTT backfill needs the owner's word.** Migrating production with the approved-rules release runs `_post/024`, which enrols every active teacher. IT runs the catalog check's `rttBackfillPreview` on production first, the rehearsal below passes, and the owner approves migrating production in writing.

## Before the release (the day before)

| # | Step | Who | Pass when |
|---|---|---|---|
| 1 | Run the read-only catalog check of this release's code against **production** and send the whole output: `docker compose run --rm migrate pnpm exec tsx scripts/catalog-check.ts` | IT | `foreignLedgerRows` is 0 and no invariant is above 0, except, before the approved-rules release, `activeTeachersWithoutRttEnrolment` and `inactiveTeachersWithOpenRttEnrolment` where `programme_enrolments` already exists (they count what `_post/024` will put right), and `appFunctionsExecutableByPublic`, which reads 4 on production before this release: the trigger functions `audit_log_block_mutations`, `class_carries_students`, `learner_follows_class` and `sync_class_students_count`, which no `_post` file ever took from PUBLIC (PLAN L-28). The release's first deploy brings it to 0; any other function there, or a count other than 4, is reported before the release. Before the release its manifest cannot match yet (the release's migrations are not applied), so the check prints `[catalog] DIFFERENT …` lines and exits 1; each of those lines must be one the release's own migrations explain, and any other difference stops the release |
| 2 | Read the counts the release will act on (meeting durations that are not numbers, orphan recording links, `mentorLoginsWithoutActiveMentorRow`, and for the approved-rules release `rttBackfillPreview`: active teachers it enrols, inactive teachers it records as withdrawn or leaves out) and tell the owner who will be affected | IT + owner | Owner has seen them. For the approved-rules release, the owner has approved migrating production in writing |
| 3 | Rehearse on staging from a restored production dump ("Rehearsal on a restored dump" below) | IT | All pass on staging |
| 4 | Announce the window to admins: **no CSV imports and no grid edits** from 30 minutes before to the end of the release | Owner | Announced |

## The release

| # | Step | Pass when |
|---|---|---|
| 5 | **Fresh backup, off the box**, taken after the CSV freeze starts: `bash scripts/backup.sh` (the full run, not the database-only one `deploy.sh` takes). Confirm the off-site copy exists | The backup and its off-site copy are listed with today's time |
| 6 | Deploy: run `bash scripts/preflight.sh` first and read its `APP_URL` line (`deploy.sh` does not run it; since 174e2ea it fails an `APP_URL` that is not `https://` on a public `DOMAIN`; on a host already serving, its "port 80/443 is free" lines fail as expected, README-deploy §3), then `./scripts/deploy.sh` (or the merge that triggers it, once P0-01 says how). It migrates **before** anything that is serving changes; if a migration fails, the old containers keep serving | `preflight.sh`'s `APP_URL` line is ok; `deploy.sh` finishes; the migrate log shows each migration's self-check passed and no `lock_timeout` error |
| 7 | Copy every `[migrate] NOTICE:` line from the deploy output into the release record. They are the only record of data the migration changed (README-deploy §4). For the approved-rules release: compare `[_post/024] RTT enrolment: …` with step 2's `rttBackfillPreview` (active teachers enrolled = `activeTeachers` − `activeWithRttEnrolment`, withdrawn = `inactiveWithEvidence`, left without one = `inactiveWithoutEvidence`; the first count, open enrolments of inactive teachers closed, is not in the preview). `[_post/027] a completion lapse is judged over what it was recorded on, by her own records alone` and `[_post/028] a teacher's delete takes her unsent plans` say those files' self-checks passed. `[_post/028] N outlines with no owner are in draft` counts plans no screen makes: each is most likely a teacher deleted before this release whose unsent plan became a programme outline; they stay readable as programme outlines, and the owner decides about each by hand. On the release's **first** deploy, `_post/always/002` prints four NOTICEs, `[_post/always/002] revoked EXECUTE from PUBLIC, anon, authenticated on public.<function>()`, one for each function of step 1; the **second** deploy, and every later one, prints none. A later deploy that prints one means something gave PUBLIC that EXECUTE back (a `--no-acl` restore, a hand-made function): record it | Saved; the counts agree, or each difference is a teacher added or deactivated since the preview; the four `_post/always/002` NOTICEs on the first deploy and none on the second |
| 8 | Post-deploy invariants: run the catalog check again | Exit code 0: every invariant 0, `appFunctionsExecutableByPublic` included |
| 9 | Smoke: `/api/health` reports the expected migration count and storage including `documents`; `/login` renders; `tests/integration/smoke.test.mjs` against the site passes | All green |
| 10 | Manual checks (staging and production): a teacher's dashboard and `/rtt` look as before; mentor and observer counts unchanged; a `member` test login sees only Home, Inbox and Settings; an admin opens `/admin/programmes` | All as expected |
| 11 | Lift the CSV freeze | Admins told |

## If something goes wrong

- **A migration fails:** nothing to do on the site; the previous containers keep serving. Keep the log, do not re-run by hand, and report it.
- **The new images misbehave after a successful migration:** `./scripts/rollback.sh`, but only above the rollback floor:
  - once any non-RTT session exists, no image older than migration 0047;
  - once ASCEND phases exist (0048 adds them), no image older than 0045;
  - once a meeting has been cancelled under 0050, no image older than 0050;
  - once any consent original has been deleted under retention, no image older than the approved-rules release (0051);
  - once any completion rule is active, no image older than the approved-rules release.
  Below the floor, fix forward instead. Above it, an image older than the approved-rules release still lets trainers mark attendance again, shows draft lesson plans to staff again, and lets a kept login stream the videos she uploaded as a teacher again: policy and privacy regressions, not data loss, so the owner must agree before that rollback. The database rules of `_post/027` (a lapse judged over what she was recorded on) and `_post/028` (the trigger `teachers_drop_draft_plans`) stay in force under any image.
- **The data is wrong:** stop. Restoring the backup from step 5 loses every write since. That is the owner's decision, never a script's. For the RTT backfill there is a narrower manual undo (below).

## The approved-rules release (0051, `_post/023` to `_post/028`)

What it does to existing data is in `release-readiness.md` (the migrations table); the behaviour operators must know is there too. Run SQL in `psql` on the host (README-deploy §7 installs it): `psql "$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)"`.

**What each deploy prints for the security fixes.** `_post/027` (the completion lapse rule, PLAN L-27) and `_post/028` (a teacher's delete takes her unsent plans, L-31) run once, on the release's first deploy, and print the NOTICEs of step 7; later deploys print `already applied — skipping` for them. `_post/always/002` runs on every deploy: on the first it takes EXECUTE from PUBLIC on the four functions of step 1, and afterwards it prints nothing unless a function is runnable by PUBLIC again. `_post/027` changes no row: no completion exists on production before this release, and completion stays off until an administrator turns a rule on.

**Never drop `teachers_drop_draft_plans`.** `_post/028` installs this trigger on `teachers`: deleting a teacher deletes her plans that were never sent for approval, with their lessons, so that a draft never becomes a programme outline every administrator, mentor and observer can read. There is no rollback recipe for it (198577a). Do not drop or disable it by hand, while investigating a failed teacher delete or at any other time: the `_post` ledger keeps 028's row, so no later deploy puts the trigger back, and the catalog check does not look for triggers (PLAN section 17.2, known low e), so nothing would notice. A teacher delete that is refused (a classroom session of her own still points at her, as before) is resolved by moving or removing that record, never by touching the trigger.

**`_post/027` was edited in place before release** (known low f). A scratch, demo or staging database that ever applied an earlier `_post/027` (built from `task/sx-sql` before 06d52ec) keeps the earlier functions, because the ledger is by file name. Production never applied one. Reset such a database, or restore a fresh production dump, before a rehearsal.

**Do not set `CONSENT_ORIGINAL_DELETION`.** It ships unset (commented out in `.env.example`, an empty default in `docker-compose.yml`), and unset means no consent original is ever deleted. It is set only after GML's formal retention policy and a privacy and legal review approve deletion in writing, as its own change request (README-deploy, "Consent forms: the retention gate"), never as part of this release.

**Running the RTT backfill again by hand.** `_post/024` runs `rtt_enrolment_backfill()` once, and a second run writes nothing. If it must run again (after the undo below, say), set a lock timeout first: the function locks `teachers` and `programme_enrolments` against row writes, and without the timeout a blocked call queues every later write behind it.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT * FROM public.rtt_enrolment_backfill();
COMMIT;
```

It returns four counts (`closed`, `enrolled`, `withdrawn`, `left_out`); save them in the release record. A run that finds nothing to do returns 0 for the first three.

**Undoing the RTT backfill (manual, audited, the owner's decision only).** It removes the RTT enrolments the backfill made (source `backfill`) that no record is keyed to yet: no assignment submission, phase record, mentor pairing, certification or completion under them (nor an attendance mark keyed by enrolment, which only non-RTT sessions write), and not closed by an administrator since. RTT records are keyed by the teacher or her login, not by her enrolment, so they do not keep it: a teacher marked at an RTT session since the release, or with a lesson tick, a quiz or SCORM attempt, a classroom record or a video, loses her enrolment like any other, and those records stay with her. It is meant for the window right after the release; read the list it returns before `COMMIT`. It is never run by a script or as part of a rollback. Freeze CSV imports and grid edits first (step 4). It writes one `programme_enrolment.rtt_backfill_undone` audit row per removed enrolment, in the same transaction (`docs/audit-actions.md`). Put the change request's id in place of `<change request>`:

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
-- Lock the backfill's rows first, so a record being written under one commits before the delete looks.
SELECT count(*) AS locked FROM (
  SELECT 1 FROM public.programme_enrolments
   WHERE programme_id = '00000000-0000-0000-0000-000000000101' AND source = 'backfill'
     FOR UPDATE) x;
WITH undone AS (
  DELETE FROM public.programme_enrolments e
   WHERE e.programme_id = '00000000-0000-0000-0000-000000000101'
     AND e.source = 'backfill'
     AND (e.status = 'active' OR (e.status = 'withdrawn' AND e.status_reason IN
          ('Teacher record deactivated', 'Teacher record inactive at the RTT backfill')))
     AND NOT EXISTS (SELECT 1 FROM public.assignment_submissions s WHERE s.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.enrolment_phases p WHERE p.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.mentor_pairings m WHERE m.enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.certifications c WHERE c.source_enrolment_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.enrolment_completions c WHERE c.enrolment_id = e.id)
  RETURNING e.id, e.teacher_id, e.status, e.enrolled_on, e.ended_on
)
INSERT INTO public.audit_log (action, entity_type, entity_id, metadata)
SELECT 'programme_enrolment.rtt_backfill_undone', 'programme_enrolment', u.id::text,
       jsonb_build_object('teacherId', u.teacher_id, 'status', u.status, 'enrolledOn', u.enrolled_on,
                          'endedOn', u.ended_on, 'changeRequest', '<change request>')
  FROM undone u
RETURNING entity_id, metadata;
-- Read the rows it lists. COMMIT if they are the ones the owner approved removing; otherwise ROLLBACK.
COMMIT;
```

What it leaves: the triggers stay, so a teacher added or reactivated afterwards is still enrolled; enrolments with one of the enrolment-keyed records above stay; no mark, tick, attempt or other record of the teacher's is deleted; the open enrolments of inactive teachers that the backfill closed stay closed (reopening one would break the second invariant). Once it has removed an active teacher's enrolment, she is off the RTT-ALL cohort page and out of the enrolment counts on Home and in the reports, and the catalog check reports `activeTeachersWithoutRttEnrolment` above 0, and exits 1, until the backfill runs again (above), which enrols her again, or the owner decides otherwise. This SQL was run on a scratch database only (in a transaction that was rolled back), not on staging or production: with two backfilled teachers, one of them marked present at an RTT session afterwards, it removed both enrolments and wrote two audit rows, the mark stayed, and the backfill run again enrolled both.

**After an N-1 window: carry designations over again.** If an image older than this release, one that still has the designations picker, served after the migration (during the deploy, or after `rollback.sh`), its edits wrote `designation_id` without the free text. Once this release's image serves again, run `_post/023`'s UPDATE by hand; it fills only profiles whose text is still empty:

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE public.ascend_participants ap
   SET designation = btrim(left(btrim(d.label), 120))
  FROM public.designations d
 WHERE d.id = ap.designation_id AND ap.designation IS NULL AND btrim(d.label) <> '';
COMMIT;
```

The catalog check's `designationsNotCarriedOver` must then be 0. A designation the older image changed on a profile that already had text is not carried over by it; this read-only query lists those, and an admin sets each one's text in the participants grid (which also clears the old link):

```sql
SELECT ap.id, ap.full_name, ap.designation, d.label
  FROM public.ascend_participants ap
  JOIN public.designations d ON d.id = ap.designation_id
 WHERE ap.designation IS DISTINCT FROM btrim(left(btrim(d.label), 120));
```

## Rehearsal on a restored dump (staging, P0-02)

The rehearsal for the approved-rules release, on staging only, never on production. Nothing here has been run: there is no staging (P0-02) and no production dump has been available (P0-06).

1. Restore a fresh production dump on staging (README-deploy §7) and deploy the image production runs.
2. Run the catalog check (step 1) and save its output, `rttBackfillPreview` included. `appFunctionsExecutableByPublic` reads more than production's 4 here: the dump is restored with `--no-acl` (README-deploy §7), which leaves the functions that production's own `_post/always/002` does not cover (it re-revokes only those of `_post/001` to `004` and `013`) runnable by PUBLIC until this release's `_post/always/002` runs.
3. Take the CSV freeze and the backup as for the real release (steps 4 and 5), then deploy the release (step 6) and save every NOTICE line (step 7). Compare `_post/024`'s counts with the preview, as in step 7. `_post/always/002` prints one NOTICE for each function the restore left open. Deploy the same release a second time: it must apply nothing and print no `_post/always/002` NOTICE.
4. Run the catalog check again: manifest match, every invariant 0 (`activeTeachersWithoutRttEnrolment`, `inactiveTeachersWithOpenRttEnrolment`, `designationsNotCarriedOver`, `completionsLiveTwice` and `appFunctionsExecutableByPublic` included).
5. Run the backfill by hand once (above): `closed`, `enrolled` and `withdrawn` must be 0.
6. Run the undo (above) with `ROLLBACK` in place of `COMMIT`, and save what it lists: that is what an undo on production would remove.
7. Open the RTT-ALL cohort page as an admin and note how long it takes: it lists every teacher on one page.
8. Run steps 8 to 10 (step 8's catalog check with `appFunctionsExecutableByPublic` at 0). Also: `/admin/programmes/consent/retention` says "Deleting originals is switched off" and shows no button; the Programme staff grid shows "Reviews submissions" unticked on every role; the Completion rules table is empty; the delete confirmation of a test teacher with an unsent plan names "the lesson plans she never sent, with their lessons" (cancel it).
9. Put all of it in a release record marked "rehearsal", and send it to the owner with the request to migrate production.

## Release record (one per release)

Release and commit, date and time, who ran it, catalog-check outputs before and after, backup name and off-site location, migrate NOTICE lines, smoke results, manual check results, anything rolled back.
