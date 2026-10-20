# Release readiness 172

**Status: NOT READY.** Nothing in spec 172 is merged, deployed or migrated anywhere except local scratch databases.

## Phase 0 gates (no schema change may merge to `main` before these)

| Gate | Owner | State |
|---|---|---|
| P0-01 What a merge to `main` deploys (Jenkins "GML-Staging"), and the rollback owner | DevOps | Open |
| P0-02 Real staging (own Supabase, host, domain, GitHub env); QA moved off production | IT | Open |
| P0-03 PR #23 merged (one pool per process) | Owner (a merge deploys) | Open. Merged locally on this branch |
| P0-07 Upgrade check in CI | Lead | Implemented. CI not run until the branch is pushed |
| P0-08 Migration guards | Lead | Implemented |

## Other prerequisites

- **P0-06:** IT runs the read-only catalog check against production (see `quickstart.md`). Not run.
- **P0-09:** the redesign is pushed, reviewed, merged and released. Not done; the owner must approve.
- **P0-10:** release runbook drafted in `release-runbook.md` (pre-release backup, CSV freeze, rollback floors, checks). Needs IT review.
- **P0-11:** owner sign-off on the MVP-blocking business questions (`decisions.md`). Pending.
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

**Rollback floors** (images only; the database is never rolled back):
- once a non-RTT session exists: no image older than 0047;
- once ASCEND phases exist (0048 adds them): no image older than 0045;
- once a meeting is cancelled under 0050 (kept as a row): no image older than 0050, or the old image would count it again.

**Before any of this reaches production (IT):**
1. Run the read-only catalog check against production and send its output: `foreignLedgerRows` must be 0 (F2-06 now refuses to migrate otherwise), and the meeting-duration and orphan-recording counts show what 0050 will do.
2. Take a fresh backup off the box, and freeze CSV imports during the deploy.
3. Rehearse on staging (P0-02) from a restored production dump.

## Behaviour changes in R2-R7 that operators must know about

- **New role `member`.** Admins can create logins with it. It opens nothing by itself: Home, Inbox and Settings, plus Training when the login holds a live programme role, and My programmes when it has an ASCEND profile.
- **Trainers take attendance** at the sessions they are staffed on (dca5dac). Assistants do not until BQ-16 is answered. Admins reach a cohort session's sheet from the sessions table. **Nobody marks her own row, admins included** (SEC-7): an admin whose login is a teacher's or a participant's on the sheet does not see her own row and cannot save a mark for it, and Mark all present skips it; another admin marks it. The `rtt-attendance` data table stays the admin's way to correct any row.
- **`/rtt` and reading-material PDFs** are for the five pre-spec-172 roles only (8f944f9); a `member` gets 403 until BQ-40 is answered.
- **Indigenous trainers** need a live certification (BD-4). The database refuses a role or a duty without one, for every writer including CSV.
- **Consent forms** are stored in the private `documents` bucket. Only the participant and programme admins can open one, and each view is audited first. Erasing a form is a super admin's job and has a runbook in `docs/operations.md`: the DR mirror keeps a copy that a person must delete.
- **Moving a session or an enrolment to another cohort is refused while marks or attempts would be stranded** (`_post/022`, DB-1; the grid and CSV alike). A session's programme or cohort, and an enrolment's programme or cohort, cannot change while that would leave attendance marks on a session of another cohort, or attempts at a task of another cohort than the participant's. Remove the marks or the draft attempts first.
- **A task's review rule, cohort and programme are fixed once anyone has attempted it** (`_post/022`, DB-9; the grid and CSV alike). Whatever they would change to, including opening a cohort's task to all cohorts, the change is refused with a sentence saying to close the task (switch Open off) and set a new one. Title, instructions, due date, Open, kind and Required for completion stay editable. This replaces the narrower cohort rule of DB-1: a submitted attempt is never deleted, so the way out is a new task, not a changed one. One consequence: an enrolment with a submitted attempt at its cohort's own task cannot move to another cohort at all; close that enrolment and enrol the person in the other cohort.
- **The person on an enrolment is fixed once it has records** (`_post/022`, SEC-6; the grid and CSV alike). Once an enrolment has an attempt, an attendance mark or a phase record, or is closed (its outcome is a record too, RTT included), its teacher or ASCEND participant cannot be changed, because those records and the evidence files under them would pass to the new person. The grid says "enrol the other person separately". An enrolment with no records can still be corrected. Status, dates and cohort (under DB-1) are unaffected. The rule applies to each save: an admin who reopens a closed enrolment, changes the person and closes it again makes three saves, each allowed and each in the audit log, which is the control for that case.
- **Nobody verifies, rejects or completes her own record** (SEC-7, plan E.8). An admin whose login is the participant's cannot verify or reject that participant's consent form, and an admin whose login is the participant's or the teacher's on an enrolment cannot record that enrolment's completion; both say so in words and another admin does it. Recording her own consent's withdrawal, or a super admin erasing it, is not a review and stays open. The `programme-enrolments` data table's Status column stays an admin's way to correct an outcome, as the `rtt-attendance` table is for marks: an admin can set her own enrolment's status there, and the change is audited.
- **Meeting cancellation keeps the meeting** as cancelled instead of deleting it. Cancelled meetings leave every count.
- **Completion** is recorded by an admin. The indicators shown beside it are warnings, not rules (BQ-25).
- **Help text** no longer says every school is government-run, or that the app certifies teachers.

## Known gaps to close before release

- Hindi and Bhoti strings added in spec 172 are drafts and need native review, the consent wording first.
- Browser and phone walkthrough done on the local integration branch (17 Oct, local stack only; `test-evidence.md`). Not done on staging or a real device.
- The redesign absorbs the nav entries for `member`, Training and My programmes on the local branch `integration/redesign-programmes`; it is not pushed or reviewed (P0-09).
- Run releases in the window and watch for blocked writes: each `_post` lane now stops waiting for a lock after 5 s (DB-2, fixed), so a blocked statement fails the migration rather than queueing every later write behind it.
- Still to build: F2-05 (blocked on BQ-02/03), F2-07 (BQ-39), AS-13 (BQ-17), and the dashboard's programme filter (after the redesign lands, P0-09). The requirement-by-requirement state is in `readiness-report.md`; open medium and low review findings are listed below.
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
- **SEC-6 residual.** An attempt or an attendance mark share-locks its enrolment, so a change of the enrolment's person that races one waits and then sees it. A phase record only key-shares the enrolment, so an admin changing the person in the very instant someone records a phase on that enrolment can slip past the rule. Rare, and the grid's change is audited; but that phase record would then sit under the new person, and fixing it takes a data fix, since the rule now refuses the change back.
