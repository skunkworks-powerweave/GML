# Release readiness 172

**Status: NOT READY.** Nothing in spec 172 is pushed, merged into `main`, deployed, or migrated anywhere except local scratch databases and the local demo stack.

## Phase 0 gates (no schema change may merge to `main` before these)

| Gate | Owner | State |
|---|---|---|
| P0-01 What a merge to `main` deploys (Jenkins "GML-Staging"), and the rollback owner | DevOps | Open |
| P0-02 Real staging (own Supabase, host, domain, GitHub env); QA moved off production | IT | Open |
| P0-03 PR #23 merged (one pool per process) | Owner (a merge deploys) | Open. Merged locally on this branch |
| P0-07 Upgrade check in CI | Lead | Implemented. CI not run until the branch is pushed |
| P0-08 Migration guards | Lead | Implemented |

## Other prerequisites

- **P0-06:** IT runs the read-only catalog check against production (see `quickstart.md`), including its `rttBackfillPreview` (what `_post/024` will write). Not run.
- **P0-09:** the redesign is pushed, reviewed, merged and released. Not done; the owner must approve.
- **P0-10:** release runbook drafted in `release-runbook.md` (pre-release backup, CSV freeze, the RTT backfill preview and its undo, rollback floors, checks). Needs IT review.
- **P0-11:** the owner approved AP-A to AP-M on 23 Oct (`decisions.md`). Six questions are still open (`decisions.md`, "Open questions for the owner"); the defaults built apply until they are answered.
- **The production backfill (AP-A):** migrating production runs `_post/024`, which enrols every active teacher. It needs the owner's explicit approval after IT's preview and a rehearsal on a restored dump (`release-runbook.md`). Not given.
- **Backup and restore:** the drill covers the database only (`storage_verified:false`). A storage drill is planned in QR-06.

## Behaviour changes in R1 that operators must know about

- **Every role's account is re-read on each request.**
  - A deactivated mentor, observer or teacher loses access immediately, not at token expiry.
  - Role changes apply on the next request.
  - A mentor whose `mentors` record is inactive is signed out, as teachers already are.
  - Before release, run the catalog check's `mentorLoginsWithoutActiveMentorRow` count against production. Accounts with an *inactive* row will be locked out.
- **Load:** one extra primary-key read per request for non-admin roles. PR #23 must be merged first.
- **Sessions with videos:** deleting a classroom session with videos attached is refused in the admin grid.
- **Account approval** links an existing unlinked roster row only when the school, the phone and the name all match (b2dccf3; number and school alone could hand one teacher's records to someone else), instead of creating a duplicate, and stores the phone on the login.

## Schema releases on this branch (none applied outside scratch databases)

| Migration | What it does to existing data | Upgrade check from `origin/main` |
|---|---|---|
| 0044 `member` role value | None (ADD VALUE alone) | PASS |
| 0045 programme spine | Adds the RTT programme and its `RTT-ALL` cohort; existing phases become RTT's by default | PASS |
| 0046 + `_post/018` posting history | One open posting per existing teacher, start year unknown | PASS |
| 0047 + `_post/019` training delivery | Existing sessions and marks stay RTT's (defaults); new rules apply to new staffing rows only | PASS |
| 0048 + `_post/020` ASCEND | Adds the ASCEND programme and its three phases, the Ladakh State; every district placed in Ladakh; the `documents` bucket | PASS (3 phase rows added, no existing row changed) |
| 0049 + `_post/021` assignments | None; the approvals item-type check is widened | PASS |
| 0050 mentoring records | Past meetings marked `held`; numeric durations copied to `duration_minutes`; links to recordings that no longer exist cleared (count printed in the migrate log); recording link becomes a foreign key | PASS |
| `_post/022` integrity follow-ups | No row changes. Replaces rules of `_post/018`, `019` and `021` (lock order, file moves, attempt locks, forward-dated postings) and adds triggers that refuse moving a session or an enrolment to another cohort while marks or attempts would be stranded, that fix the person on an enrolment once it has attempts, marks or phases (SEC-6), and that fix a task's review rule, cohort and programme once it has attempts (DB-9). Marks already stranded before it stay as they are; the migrate log prints how many (`[_post/022] N attendance marks already fit no session; left as they are`), attempts are not counted | PASS |
| 0051 programme rules (AP-A..AP-M; task S0, 39d38e9) | No existing row changes. Widens `programme_enrolments_source_check` to allow `auto`; adds `programme_staff.reviews_submissions` (default false, so no existing role gains review), `ascend_participants.designation` (empty), `consent_documents.original_deleted_at` and `_by_user_id` (empty), and the empty tables `completion_rules`, `completion_rule_items` and `enrolment_completions` | PASS at the lead's wave gates |
| `_post/023` designation text (task S0) | Copies each participant's listed designation label into the new text field (trimmed, at most 120 characters), only where the text is still empty; `updated_at` is not touched. `designation_id` and the `designations` table stay. The migrate log prints `[_post/023] designations carried over: N`; the migration stops if a listed designation is left without text | PASS at the lead's wave gates |
| `_post/024` RTT enrolment (task A, a086017) | Installs the enrol-on-insert and deactivation trigger and the teacher-delete guard, then runs `rtt_enrolment_backfill()` once: an open RTT enrolment of an inactive teacher is withdrawn ("Teacher record deactivated"); every active teacher with no RTT enrolment is enrolled in RTT-ALL (source `backfill`, `enrolled_on` her `created_at` in IST); an inactive teacher with real RTT records gets one withdrawn row (reason "Teacher record inactive at the RTT backfill", `ended_on` her last `updated_at`); an inactive teacher with none gets nothing. Both dates are assumptions. No `teachers` row changes. The migrate log prints the four counts (`[_post/024] RTT enrolment: …`); the migration stops if an active teacher is left without an RTT enrolment or an inactive one keeps an open one. Where `programme_enrolments` is still empty, as when it arrives in the same release, that is one row per active teacher | PASS at the lead's wave gates. Production: IT's preview first, then the owner's approval |
| `_post/025` completion rules (task J1, cc23af1) | No row changes. Installs `completion_rule_status`, `apply_programme_completion`, `programme_completion_sweep` and six triggers; EXECUTE is revoked from PUBLIC. No migration seeds a rule, so nothing completes until an administrator turns one on | PASS at the lead's wave gates |
| `_post/026` completion lapse sweep (task J3, 6994192) | No row changes. Replaces `programme_completion_sweep` (same signature): it also flags a live automatic completion whose rule no longer holds (L-14) | PASS at the lead's wave gates |

**Rollback floors** (images only; the database is never rolled back):
- once a non-RTT session exists: no image older than 0047;
- once ASCEND phases exist (0048 adds them): no image older than 0045;
- once a meeting is cancelled under 0050 (kept as a row): no image older than 0050, or the old image would count it again;
- once any consent original has been deleted under retention: no image older than this release;
- once any completion rule is active: no image older than this release;
- an older image than this release would also let trainers mark attendance again and show draft lesson plans to staff again. Those are policy and privacy regressions, not data loss; the owner must agree before such a rollback.

**Before any of this reaches production (IT):**
1. Run the read-only catalog check against production and send its output: `foreignLedgerRows` must be 0 (F2-06 now refuses to migrate otherwise), the meeting-duration and orphan-recording counts show what 0050 will do, and `rttBackfillPreview` shows what `_post/024` will do (active teachers it enrols, inactive teachers it records as withdrawn or leaves out).
2. Take a fresh backup off the box, and freeze CSV imports during the deploy.
3. Rehearse on staging (P0-02) from a restored production dump (`release-runbook.md`, "Rehearsal on a restored dump").

## Behaviour changes in R2-R7 that operators must know about

- **New role `member`.** Admins can create logins with it. It opens nothing by itself: Home, Inbox and Settings, plus Training when the login holds a live programme role, and My programmes when it has an ASCEND profile.
- **Attendance is taken by GML administrators** (programme and super admins), since AP-D (task D, bec84f9); trainers marked their staffed sessions before it (dca5dac). A trainer or an assistant opens her session's sheet read only ("View attendance"). Admins reach a cohort session's sheet from the sessions table. **Nobody marks her own row, admins included** (SEC-7): an admin whose login is a teacher's or a participant's on the sheet does not see her own row and cannot save a mark for it, and Mark all present skips it; another admin marks it. The `rtt-attendance` data table stays the admin's way to correct any row.
- **`/rtt` and reading-material PDFs** are for the five pre-spec-172 roles only (8f944f9); a `member` gets 403. A trainer reads the material of an RTT session she teaches on `/training/material/<session>` instead (RT-21, task F1).
- **Indigenous trainers** need a live certification (BD-4). The database refuses a role or a duty without one, for every writer including CSV.
- **Consent forms** are stored in the private `documents` bucket. Only the participant and programme admins can open one, and each view is audited first. Erasing a form is a super admin's job and has a runbook in `docs/operations.md`: the DR mirror keeps a copy that a person must delete.
- **Moving a session or an enrolment to another cohort is refused while marks or attempts would be stranded** (`_post/022`, DB-1; the grid and CSV alike). A session's programme or cohort, and an enrolment's programme or cohort, cannot change while that would leave attendance marks on a session of another cohort, or attempts at a task of another cohort than the participant's. Remove the marks or the draft attempts first.
- **A task's review rule, cohort and programme are fixed once anyone has attempted it** (`_post/022`, DB-9; the grid and CSV alike). Whatever they would change to, including opening a cohort's task to all cohorts, the change is refused with a sentence saying to close the task (switch Open off) and set a new one. Title, instructions, due date, Open, kind and Required for completion stay editable. This replaces the narrower cohort rule of DB-1: a submitted attempt is never deleted, so the way out is a new task, not a changed one. One consequence: an enrolment with a submitted attempt at its cohort's own task cannot move to another cohort at all; close that enrolment and enrol the person in the other cohort.
- **The person on an enrolment is fixed once it has records** (`_post/022`, SEC-6; the grid and CSV alike). Once an enrolment has an attempt, an attendance mark or a phase record, or is closed (its outcome is a record too, RTT included), its teacher or ASCEND participant cannot be changed, because those records and the evidence files under them would pass to the new person. The grid says "enrol the other person separately". An enrolment with no records can still be corrected. Status, dates and cohort (under DB-1) are unaffected. The rule applies to each save: an admin who reopens a closed enrolment, changes the person and closes it again makes three saves, each allowed and each in the audit log, which is the control for that case.
- **Nobody verifies, rejects or completes her own record** (SEC-7, plan E.8). An admin whose login is the participant's cannot verify or reject that participant's consent form, and an admin whose login is the participant's or the teacher's on an enrolment cannot record that enrolment's completion; both say so in words and another admin does it. Recording her own consent's withdrawal, or a super admin erasing it, is not a review and stays open. The `programme-enrolments` data table's Status column stays an admin's way to correct an outcome, as the `rtt-attendance` table is for marks, but never her own: the grid and its CSV refuse an administrator's change to the status of her own enrolment, and the move or delete of her own closed one ("This is your own enrolment: another administrator changes its status."; task RG1, 7df1fed), and another administrator makes it. A move into or out of an outcome there also needs a reason typed for that change.
- **Meeting cancellation keeps the meeting** as cancelled instead of deleting it. Cancelled meetings leave every count.
- **Completion** is recorded by an admin, with a reason for either outcome, or automatically once a completion rule is on (AP-J, below). The indicators shown beside it are warnings, not rules.
- **Help text** no longer says every school is government-run, or that the app certifies teachers.

## Behaviour changes from the approved rules (AP-A to AP-M) that operators must know about

Built on `feat/programme-foundation` in waves 1 to 5 (`tasks.md`, "Approved rules sprint"); the defaults where the approvals left room are in `decisions.md`.

- **Every active teacher is enrolled in RTT automatically** (AP-A, task A). The migration enrols the existing ones (`_post/024`); a teacher added later by any writer (grid, CSV, account approval, SQL) is enrolled in RTT-ALL at once, with source "added automatically with the teacher". Deactivating a teacher withdraws her open RTT enrolment; reactivating her reopens only one the system closed. The grid and CSV refuse an open RTT enrolment for an inactive teacher, and refuse deleting an active teacher's open one (withdraw it instead) or moving it to another programme. The RTT-ALL cohort page now lists every teacher, on one page, and the programme reports count them all.
- **Kept and locked logins** (AP-C, task C). A teacher or mentor whose own record is inactive keeps her login as a `member` while a live programme role or an active ASCEND profile remains: she loses that record's pages and keeps Training or My programmes. A `member` whose every responsibility has ended is refused at sign-in. Nothing is written to `users`; the lock is worked out on each request, so no admin page shows a "locked" flag. On WhatsApp a kept login is a `member` sender and a locked login is no sender.
- **Programme roles are revoked, never deleted** (L-3, task DE). The Programme staff grid refuses a delete and says to use Revoke, with a reason.
- **Trainers no longer take attendance** (AP-D, task D). GML administrators record and correct every mark, on the session's sheet or in the `rtt-attendance` data table. Trainers and assistants see their own sessions' sheets read only, and the assistant's sheet shows no consent status. From the release on, admins take every session's attendance.
- **A trainer reviews only when an admin ticks the flag** (AP-E, tasks E1 and E2). "Reviews submissions" on a trainer or indigenous-trainer role in the Programme staff grid lets her approve or request changes on the attempts of that role's programme, or its cohort; rejecting stays an administrator's. Every role starts unticked, so no trainer reviews until an admin ticks it. Reviewers use `/approvals`, see names only, and get the count on the Training item and on `/training`.
- **Completion needs a reason for either outcome** (AP-J, task J3). "Record as completed" and "Record as not completed" on the cohort page both need a reason, and recording completed writes a completion record.
- **Automatic completion is off until an admin turns a rule on** (AP-J, tasks J1 to J4). Rules and their requirements are set in the data tables "Completion rules" and "Completion requirements"; every rule starts off and no migration adds one. Once a rule is on, an active enrolment that meets it is completed by the database at the commit of the mark, approval or phase that met it, by the nightly sweep, or by "Check completion now" on the cohort page; an administrator's own enrolment never is. A later correction marks the completion "lapsed" and never undoes it; an admin revokes it (which reopens the enrolment) or keeps it. Completion never writes a certification.
- **The designation is free text** (AP-H, task H). The Designations table is gone from the admin data tables; the participants grid and CSV take the designation as typed, and a participant can change her own on her profile page.
- **Deleting consent originals is behind a legal gate, and off** (AP-G, task G). `/admin/programmes/consent/retention` lists which originals would be due; with `CONSENT_ORIGINAL_DELETION` unset (every shipped configuration) it deletes nothing and shows no button. IT sets it only after GML's written retention policy and a privacy and legal review; there is no schedule.
- **Bulk onboarding, and activating its logins by hand** (AP-I, task I). "Onboard participants" on `/admin/programmes` takes one cohort's CSV of at most 200 people. A new login has an unknown random password and cannot be used until an admin uses "Set password" on Users at handover; the person then chooses her own at first sign-in. No password is in any file, report or log (`docs/operations.md`).
- **Draft lesson plans are private to their author** (AP-M, tasks M and RG2). Administrators, mentors and observers no longer see a plan that was never sent, in the pages or in the admin data tables; they see it once she sends it. A session that uses a lesson of a draft plan shows a sentence instead of the lesson.
- **Learning started before a transfer stays open** (AP-B, task B). After a transfer or a school correction, a subject she had started stays open to her; the postings page lists it under "Learning kept from earlier postings" and `/rtt` marks it "Started at an earlier school". "Kept" means started and outside her current place, so a teacher who never moved sees the mark too when an admin re-scopes a subject she started (L-15). Staff reports keep counting her at her current school.
- **Certification eligibility is a warning** (AP-F, task F2). Saving a certification in the grid warns unless the teacher is active, at a school recorded as government, in Ladakh; it never blocks.
- **Session material for trainers** (AP-F, task F1). A trainer on an RTT session opens "Session material" on `/training`, read only.
- **Consent wording in English** (AP-K, task J4). The participant's consent block is shown in English whatever her language.

## Known gaps to close before release

- hi and bo are drafts, not reviewed; consent wording is shown in English only. GML's reviewer (Tashi) has not checked the Hindi or Bhoti strings added in spec 172, and nothing in the product claims they are reviewed.
- Browser and phone walkthrough done on the local integration branch (17 Oct, local stack only; `test-evidence.md`). Not done on staging or a real device.
- The redesign absorbs the nav entries for `member`, Training and My programmes on the local branch `integration/redesign-programmes`; it is not pushed or reviewed (P0-09).
- Run releases in the window and watch for blocked writes: each `_post` lane now stops waiting for a lock after 5 s (DB-2, fixed), so a blocked statement fails the migration rather than queueing every later write behind it.
- F2-05, F2-07 and AS-13 are now built (AP-A, AP-I, AP-E). The dashboard's programme filter is built on the integration branch only (3c64c76), and AP-L's Home consent figure is task L there (8672962, 8363daa, committed on integration after P5; its review and gate are not recorded here yet); both reach production only with the redesign (P0-09). The requirement-by-requirement state is in `readiness-report.md`; open medium and low review findings are listed below.
- Open external approvals (PLAN section 8): the owner's approval to migrate production (the RTT backfill), real staging and real-service E2E (P0-02), push, CI, merge and deploy (P0-01, P0-03, P0-05, P0-09), GML's retention policy and legal review before any consent original is deleted, reviewed Hindi and Bhoti, e-mail delivery for activation, deleting DR copies after a retention run, GML's definition of an RTT cycle, and programme-scoped admins (BQ-29). None is given.
- Open review findings: FLOW-8 (a submitted training observation is readable only by its author and admins; BQ-19) and the DB-5 residual (a rare deadlock that Postgres aborts and a retry clears; see Known limitations). The medium ones are fixed, below.

## Review findings fixed on this branch

Commits are on `feat/programme-foundation`; "`task/followups-consent-db`" is the follow-up branch cut from 238d036 that completes a fix and is now merged into `feat/programme-foundation` (767d93b); "`task/final-followups`" is cut from that merge and not yet merged; "`task/sec-final`" is cut from `task/final-followups` (4e21ec8) and not pushed or merged.

| Finding | What was wrong | Fixed in |
|---|---|---|
| DB-1 | The attendance-cohort rule was checked on attendance writes only, so moving a session or an enrolment stranded marks (and, for attempts, an enrolment could leave the cohort of its tasks) | c3df0e5; race test 43dc6cd; attempts and their lock: `task/followups-consent-db`; an assignment's cohort change, with its lock: `task/final-followups`; that task rule is widened and replaced by DB-9 |
| DB-2 | `_post` files ran with no `lock_timeout` | ab66b45 |
| DB-4 | The demo purge did not know the new RESTRICT references | b554588; a late mark or attempt waits for the purge's lock on the enrolments: `task/followups-consent-db` |
| DB-7 | A file could be moved between attempts that were not both drafts | c3df0e5 |
| RTT-5 / DB-8 | A grid or CSV school change failed after a forward-dated transfer | c3df0e5 |
| SEC-3 | An admin linked as a participant could approve her own attempt; `userRoles` was enforced only in the picker | 187078f, c36f514 |
| SEC-4 | A participant could replace her own verified consent through the API | 61a60c7; completed in `task/followups-consent-db` (a programme is required, a general form counts, /programmes offers the upload only where she is enrolled) |
| DB-9 | Changing a task's review rule, cohort or programme after attempts existed stranded or miscounted them (a no-review attempt became undecidable and stopped counting) | d0efc4b, 2157707 (`task/sec-final`): `assignment_keeps_submissions` in `_post/022`; tests `DB-9` in `assignments.test.ts` (SQL and the race with an attempt) and `admin-assignments.test.ts` (the grid, in words) |
| SEC-6 | Changing who an enrolment is for, in the grid or a CSV, handed its attempts, evidence files, feedback and attendance to the new person | d0efc4b, 2157707 (`task/sec-final`): `programme_enrolment_person_fixed` in `_post/022`; test `SEC-6` in `admin-programme-enrolments.test.ts` (grid, CSV, raw SQL, three languages) |
| SEC-7 | Self-review: an admin could verify her own consent form, record her own enrolment's completion, and mark her own attendance | 6922740 (`task/sec-final`): `changeConsent`, `recordCompletion`, the attendance sheet; tests `SEC-7` in `consent-review`, `programme-completion`, `rtt-attendance-marking` and `cohort-attendance` |
| FLOW-5 | A teacher enrolled in ASCEND through the grid had no participant view | a4ac472 |
| FLOW-6 | No admin upload of a paper consent for a participant without a login | 518ebf1 |
| FLOW-7 | Webinar minutes had no writer | b32179c; minutes typed for a row without Present or Late are refused, not dropped: `task/followups-consent-db`; the refusal has its own sentence, not "that form could not be read": `task/final-followups` |
| FLOW-11 | An in-person session showed its raw type | b32179c |
| FLOW-12 | An assignment decision notification did not open the attempt | 97ecc9e |
| RTT-1, RTT-6 | The pairing page counted cancelled and missed meetings; the outcome action never recounted | 2cdaea2, 2ef242f |
| TP-07 | The repo schools subtitle called every school government | d8a7a7d |

## Known limitations

- **DB-5 residual (lock order, `_post/022`).** `_post/022` replaces `_post/019`'s lock order with role, then certification, then session, and `session_staff_consistent` takes no lock on an update that changes none of the session, the role, the duty or its removal. One pair remains: an admin editing a certification's `valid_until` (certification first, then the roles on it) at the same instant as someone staffing a session on a role resting on it (role first, then certification) can deadlock. Postgres aborts one of them with `40P01`; nothing is corrupted, and retrying the aborted action works.
- **Completion timing (AP-J).** The automatic writer skips an enrolment another transaction holds (`SKIP LOCKED`), so such a completion waits for the next trigger, "Check completion now" or the nightly sweep. A lapse that no write could see is flagged by the next nightly sweep (`_post/026`, L-14).
- **Completion-rule guards (L-18), accepted.** A requirement added by a grid create or a CSV insert at the very moment its rule is turned on can slip in; and a CSV and a grid edit of the same rules can deadlock, which Postgres detects and aborts visibly. No data is at risk in either.
- **SEC-6 residual.** An attempt or an attendance mark share-locks its enrolment, so a change of the enrolment's person that races one waits and then sees it. A phase record only key-shares the enrolment, so an admin changing the person in the very instant someone records a phase on that enrolment can slip past the rule. Rare, and the grid's change is audited; but that phase record would then sit under the new person, and fixing it takes a data fix, since the rule now refuses the change back.
