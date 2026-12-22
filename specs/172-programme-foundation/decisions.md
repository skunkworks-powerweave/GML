# Decisions 172

## Confirmed by the owner

| ID | Decision | Date |
|---|---|---|
| BD-1 | Trainers, assistant and indigenous trainers, training observers, volunteers and ASCEND participants all sign in | 17 Oct 2026 |
| BD-2 | Posting history in years only; the current posting is open-ended | 17 Oct 2026 |
| BD-3 | ASCEND v1 is tracking only. Replaced for learning content by BD-3b on 23 Dec 2026 (`specs/174-ascend-workbook/spec.md`) | 17 Oct 2026 |
| BD-4 | Indigenous-trainer certification is recorded and required before assignment | 17 Oct 2026 |
| — | Execute the master plan (`plan.md`): Phase 0, then R1–R7, with ADR-01 to ADR-28 as written | 17 Oct 2026 |

## Approved by the owner, 23 October 2026

The GML team's answers (team feature update, 21 Oct) and the owner's product decisions, given in the final master execution prompt of 23 Oct. These are the target behaviour. Each row names the earlier question it settles.

| ID | Decision | Settles | Notes |
|---|---|---|---|
| AP-A | Every active RTT teacher is enrolled in RTT automatically (no re-registration; logins unchanged; history kept). New eligible teachers are enrolled automatically. Inactive teachers keep their records and are not counted; one who really took part in RTT gets an inactive or withdrawn enrolment; nobody gets an invented enrolment; nobody is reactivated automatically. The backfill is repeatable without duplicates | BQ-02/03 | Run on production only with explicit approval |
| AP-B | After a transfer, learning a teacher already started at the previous posting stays open so it can be finished; new location-specific content follows the current school; the exception is narrow and auditable; attempts and scores are never lost or duplicated. Posting years stay calendar years, shared transfer years allowed | BQ-09 (changed), BQ-05 | |
| AP-C | One login holds several responsibilities. An inactive teacher or mentor record denies only that record's pages while another live responsibility remains; the login is locked only when none remains | BQ-20 (proposed default approved) | Integrate `task/bq-20-proposed` |
| AP-D | Training attendance is recorded and corrected by GML administrators only (super and programme admins). Trainers may view attendance for their assigned sessions; assistants read only; volunteers only what their duty allows; nobody else creates or edits marks. Audited. No trainer edit window | BQ-16 (changed) | Programme admins are not scoped to programmes today (BQ-29 open) |
| AP-E | Assignments are reviewed by administrators and by trainers assigned to the participant's programme or cohort; no self-review; revoking the assignment removes the right; attempts stay immutable; unlimited resubmission | BQ-17 (changed) | |
| AP-F | Access follows actual assignments: trainers see only their programmes, cohorts, sessions and participants; assistants only their session information; volunteers only their duty. Indigenous trainers need recorded certification; revocation or expiry stops future duties and keeps history; "government teacher from Ladakh" is a warning, not a block. RTT trainers may open the learning material of the sessions they are assigned to teach | BQ-13, BQ-14, BQ-18, BQ-40 | |
| AP-G | Consent forms are private and locked once received or verified; no self-approval; withdrawal and erasure audited. Target retention: the original is deleted 90 days after participation ends (completion or withdrawal); only essential administrative information is kept | BQ-24 | **Legal gate:** automatic or bulk deletion stays disabled until GML's formal retention policy and a privacy/legal review approve it. Exporting to a spreadsheet does not remove privacy obligations |
| AP-H | ASCEND designation is free text (Headmaster, ZEO, ZRP, Principal, DIET Coordinator, ...); existing values are kept; institution or school stays optional | BQ-23 (designation changed; "NA to all" approved) | State/UT scope and RTT picker filtering not decided |
| AP-I | Administrators onboard many participant logins at once (for example a CSV): validation, duplicate detection, matching and linking, enrolment, a report, audit, safe re-upload, secure activation. No plaintext passwords in exports, logs or reports. People without e-mail keep profiles without a login | BQ-39, BQ-22 | |
| AP-J | Completion is recognised automatically when a participant meets the programme's configured requirements. ASCEND starting rule: all mandatory phases completed, at least 80% attendance at required sessions, all mandatory assignments submitted and approved, nothing required outstanding. RTT supports completion of a defined cycle or pathway, and teachers stay eligible for later cycles. Requirements are explicit and configurable; nothing is completed automatically where requirements are not defined; the admin action stays as an override with a reason and audit; nobody completes their own enrolment; completion is not certification | BQ-25 (changed) | |
| AP-K | English is the primary language; learning materials and consent wording are in English; working Hindi and Bhoti support stays, but is not claimed as reviewed until GML's reviewer (Tashi) checks it | — | |
| AP-L | The Programmes panel stays on the administrator's Home; Home, cohort pages and downloads give the same figures | — | |
| AP-M | Unsubmitted lesson-plan drafts are private to their author, as the screen promises; authorised staff see them after submission | BQ-31 | |

## Decisions taken while implementing AP-A..AP-M

Where the approvals left room, the build took the conservative default below (`approved-rules/PLAN.md` section 7). Each one can be reversed in a small change. The lead decisions made between waves and after the final checks (PLAN sections 12 to 17) are folded in where they changed what was built; the purely procedural ones (gates, test isolation, commit trailers, E2E wording) stay in the plan. Everything below is built on `feat/programme-foundation` (b515574 after the gate-9 security fixes and the UAT fixes; local, not pushed) unless it says otherwise; commits are the task merges.

**A: RTT enrolment** (task A, a086017)
1. Eligible means every **active** `teachers` row. Every enrolment goes to RTT-ALL (there are no intake cohorts).
2. "Real evidence" of taking part means present or late RTT marks; her own RTT learning records (lesson and reading ticks, attempts or submissions of quizzes on an RTT subject, SCORM attempts); classroom records (cycles, classroom sessions, plans, assessments); her own teach-back, observation-cycle or classroom-session videos. Absent-only or excused-only marks, pairings, class links and phase fields typed by admins do not count (`teacher_has_rtt_evidence` in `_post/024`, the same text as `packages/db/scripts/rtt-evidence-sql.ts`).
3. The backfill skips anyone who has any RTT enrolment, in any status or cohort. It never changes a `teachers` row.
4. Deactivating a teacher sets her open RTT enrolment to `withdrawn` with the reason "Teacher record deactivated". Reactivating her reopens only an enrolment the system closed; one an admin closed stays closed.
5. Rows the enrol-on-insert trigger makes have source `auto`; rows the one-time backfill makes have source `backfill` (L-12). Deleting a teacher deletes only an enrolment the system made and moved, with no records under it (attempts, marks, phases, pairings, certifications, completions); otherwise the delete is refused, as before.
6. `enrolled_on` is the teacher's `created_at` (IST), and a withdrawn row's `ended_on` her last `updated_at`. Both are stated assumptions. An inactive teacher with RTT records gets one withdrawn row with these dates (L-12).
7. There is no audit row per trigger. The enrolment carries the reason, the actor and the time, and the backfill prints its counts in the migrate log.
8. The backfill runs inside the release migration (`_post/024`), so migrating production runs it. That needs the owner's explicit approval after IT's preview (`release-runbook.md`).
9. The grid and CSV keep an active teacher's RTT enrolment: an open one is not deleted (it is withdrawn instead), a closed one only while she has an open one, and none is moved to another programme (L-9, RG2 abec9ae). An open RTT enrolment of an inactive teacher is refused (RG1 7df1fed).

**B: transfers** (task B, 094993b)
1. The rule is derived, with no carry-over table. A subject stays open when she has her own activity on it, or a present or late mark.
2. The unit is the subject. There is no expiry. A school correction also keeps started work.
3. Staff reports keep attributing her to her current school.
4. The exception is audited three ways: the postings page card, `keptSubjectIds` in the transfer and correction audit rows, and the evidence rows themselves.
5. **"Kept" means started, and outside her current place** (`keptRttSubjects` in `apps/web/src/lib/rtt/scope.ts`; L-15). It is not "started at another school": a teacher who never moved also sees "Started at an earlier school" on `/rtt`, and her postings page lists the subject under "Learning kept from earlier postings", when an administrator re-scopes a subject she started to another district or zone. This stands as built.

**C: one login, many responsibilities** (task C, 323aec7; SX-ID d24eac2)
1. A kept login acts as `member`.
2. The ASCEND grant is an **active participant profile**, in any enrolment status.
3. A `member` is locked only when every responsibility she held has ended. A new login, or one whose only role starts in the future, stays open.
4. The lock is computed on each request and never written to `users`.
5. A locked login is not a WhatsApp sender. My programmes needs an active profile, and so does handing in her own consent form (L-2, E1 d1370cd); viewing her earlier documents is unchanged.
6. There is no "locked" chip in the admin pages.
7. Programme roles are revoked, never deleted: the `programme-staff` grid refuses a delete in words and points to Revoke (L-3, DE c2208f7). The paragraph on BQ-20 below says what that means for the lock.
8. A kept login no longer opens the classroom, observation and mentorship videos she uploaded as a teacher or mentor, and being their uploader no longer waives a section password for her: the uploader shortcut applies only to the five pre-spec-172 roles, or to the generic WhatsApp clips credited to her (L-30, SX-ID d24eac2). An administrator retrieves a recording for her; reactivating her record restores her access. A generic WhatsApp clip she sent while still a teacher stays reachable to her by id (known low c, PLAN section 17.2).

**D: attendance** (task D, bec84f9)
1. Trainer and assistant duties get `attendance.view`. The assistant sees the assistant projection, without consent status. Observers and support see no sheet. A volunteer gets exactly her duty's rights.
2. The save action is admin-only (`/forbidden` for everyone else). The read-only sheet hides the viewer's own row.
3. The audit row records each changed row (from, to, minutes) inside the save's transaction.
4. No database trigger enforces who marks. Marks trainers made before the release stay as history.
5. Programme admins stay global (BQ-29 is still open).

**E: assignment reviews** (tasks E1 d1370cd, E2 543d1dc, F1 da2fce7)
1. A trainer or indigenous trainer reviews only when an administrator ticks "Reviews submissions" on her role (default off). This keeps a programme-wide RTT trainer from silently gaining every teacher's work.
2. Trainers approve or request changes. Rejecting stays an administrator's decision.
3. The scope is the enrolment's programme, and the role's cohort when the role names one. Session duties do not grant review.
4. Reviewers see names only, never e-mail, phone, school or consent.
5. The badge sits on the Training item, with a link on `/training`. There is no new nav item.

**F: trainers, volunteers, certification** (tasks F1 da2fce7, F2 80eb1ab)
1. RT-21 is a separate read-only page, `/training/material/[sessionId]`, for the `trainer` duty on RTT sessions. It narrows to the session's module when one is set, and viewing it is not audited.
2. The eligibility warning appears when a certification is saved in the grid (certifications have no CSV import). It warns unless the teacher is active, at a school recorded as government, in Ladakh (state `LA`). An unknown school type also warns. It never blocks.

**G: consent** (task G, 8abf5c3)
1. Received or verified forms stay locked for the participant (SEC-4). The authorised correction is an administrator's upload, which supersedes the old form and is audited with `supersedes`. Another administrator verifies it (SEC-7). This is unchanged. Not yet enforced: the admin who uploaded a correction can verify it herself (UAT M7, open; open question 7 below, PLAN section 17.1 OD-1).
2. Retention keeps the consent row, its status and its verification fields, the profile and the enrolments. It deletes the stored file, its original filename and the review note.
3. The gate is the environment variable `CONSENT_ORIGINAL_DELETION=enabled`, set by IT only after written approval. It is not an admin setting.
4. There is no schedule. Deletion is a manual super-admin batch of at most 100 forms, taken from the dry run's ids and re-checked under lock.
5. A form whose participant was never enrolled is never due; a person decides.
6. Minimising the rest of the profile after the 90 days is not built. It is a legal question (PLAN section 8).

**H: designation** (task H, 935ba4a)
1. Free text, 1 to 120 characters, trimmed, stored as written. The designations grid is removed. The table and `designation_id` stay until a later contract release; every designation write (grid, CSV, her own edit) clears `designation_id`, and the catalog check's `designationsNotCarriedOver` counts a listed designation left without text (L-1).
2. A participant edits only her own designation, on `/programmes/profile`, audited without values.

**I: bulk onboarding** (task I, 9ecc86e; SX-ONB 35826ac)
1. Tracking programmes only, one cohort per upload, at most 200 rows.
2. Matching is by e-mail, else by folded name and phone. A name alone never matches. The fold is one whitespace fold, the same in JavaScript and SQL (`nameKey` / `nameKeySql` over `NAME_SPACES`), for onboarding, the grid CSV and an account request's roster match, so a name pasted with a no-break space matches her stored profile; new names are stored with plain spaces, and no stored name was migrated (L-29, SX-ONB 35826ac). Invisible format characters and Unicode composition are not folded (known low b).
3. Onboarding never overwrites a profile, changes an existing login's role or reactivates anyone.
4. Each row needs an e-mail or a phone. A row without e-mail gets a profile and an enrolment, and no login.
5. A new login gets the system role `member` only. Programme roles stay in the Programme staff grid and its CSV.
6. Activation is the existing per-person "Set password" at handover, followed by a forced change at first sign-in. One-time recovery links (`generateLink`) are rejected, because link previews consume them.
7. The page is linked from `/admin/programmes`, beside consent and reports, not from the admin hub (L-24).

**J: completion** (tasks J1 cc23af1, J2 13e3c22, J3 6994192, J4 6be2e8f, the lead's follow-up LA 61343d5, and SX-SQL 6a7215b)
1. Rules list explicit items: phases, tasks and sessions. Rules start inactive, the attendance default is 80%, and no migration seeds a rule. GML configures the ASCEND rule; the demo seed's rules are demo data.
2. Closing rules complete the enrolment. Cycle rules record a completion beside an open enrolment. RTT rules never close (CHECK), and RTT phase items are refused.
3. Attendance counts present or late, over the listed sessions that are not cancelled and apply to her cohort. Every listed session must have been held. Excused counts as not attended. There is no exemption for late joiners. The arithmetic is in integers: 80% of 7 sessions needs 6.
4. Only `active` enrolments complete automatically. An administrator's own enrolment never does.
5. Completion is once per rule. A revoked automatic completion is never recorded again automatically under that rule. Another active rule she meets can still complete her, including at the reopen's commit after an administrator's completion filed under no rule is revoked (L-20).
6. Lapses come only from corrections to her own records. A completion keeps what counted for her when it was recorded: every listed phase, her cohort's listed tasks and her cohort's listed sessions that were held (`evidence.requirements`, `_post/027`). It lapses only when a correction to her own records (a mark, a phase record, an attempt) means those items are no longer met, judged by her own records alone; changing the rule, its items or its sessions (cancelling, un-cancelling or rescheduling one) never flags anyone (L-27, SX-SQL 6a7215b). A lapse sets a "lapsed" warning and writes an audit row with the figures of what she was recorded on, and never undoes the completion. An admin then revokes it (which reopens the enrolment, with a reason) or keeps it. A lapse that no write could see is flagged by the nightly sweep within a day (`_post/026`, L-14, judged the same way since `_post/027`), and the app's own writers lock the enrolment first. Refusing session edits while a rule lists the session was rejected: an admin must be able to cancel a session that did not take place.
7. The admin override needs a reason for both outcomes, and `completed` writes a completion row. In the grid, nobody changes her own enrolment's status, and a move into or out of an outcome needs a newly typed reason. The cohort page's reason label says so (L-5).
8. The completion date is the date it is recorded (IST). Completion never writes `certifications`.
9. The rule guards run inside every write's transaction, grid and CSV alike: two overlapping closing rules are never both on, a task or session an ON rule lists keeps its cohort, and a rule that asks for attendance but lists no session is not turned on (L-18). Accepted, with no data at risk: a requirement added by a grid create or CSV insert at the instant its rule is turned on, and a lock-order deadlock between a CSV and a grid edit of the same rules, which Postgres detects and aborts visibly.

**K:** only the participant-facing consent wording is forced to English (`lang="en"`, J4). Admin pages stay localised. Nothing claims the hi or bo text is reviewed.

**L:** places are attributed to the current place, as built. The rule figures (attendance against the rule, the completion date and method) come from one SQL function, `completion_rule_status`, through `completionStatus` (`apps/web/src/lib/programmes/completion.ts`); Home and the reports count completed enrolments by status, which automatic closures set, so Completions agrees everywhere. The Home panel's consent figure counts general consents too: that change is integration-only (task L, 8672962 and 8363daa on `integration/redesign-programmes`), not on this branch.

**M: draft privacy** (tasks M 48f8df1, RG2 abec9ae, RS 85eccb2, SX-SCOPE b5f9524)
1. A draft is a plan with `approval_status = 'draft'`, that is, never sent. Admins are excluded from it too, in the pages and in the admin grids.
2. Programme outlines are unchanged. Session drafts are out of scope; their copy is corrected instead.
3. A session that uses a lesson from a draft plan shows a sentence instead of the lesson.
4. `/repo/subjects` counts and `/repo/resources` subject lists, which were always empty, were fixed on the way (L-4).
5. Deleting a teacher deletes her unsent plans and their lessons, so a draft never becomes a programme outline that all staff can read (`_post/028`, trigger `teachers_drop_draft_plans`); the delete's confirmation names them, and the trigger is never dropped by hand. A plan she sent stays, with no owner. Changing a session's teacher re-runs the secret-link check, and administrators cannot write a plan's owner through the course-outlines grid or CSV (L-31, SX-SCOPE b5f9524). The audit log still shows administrators that a teacher has an unsent plan, with its subject, grade and term (known low a; open question 12 below).

**Grid messages.** A grid delete refused by a foreign key or a 0051 constraint says the constraint's own sentence, and a refused delete of her own closed enrolment says why (L-8, RG2). `completion_rule_items_rule_fk` maps to `dbError.completionItemLink` like the other requirement links (L-10, J2 875b241, merged in 13e3c22); `admin-db-errors-programme-rules` raises it among the mapped constraints (L-21, LB a3efe42).

**Process.** One numbered migration (0051) holds all the DDL; locale keys and audit rows landed first (L0); feat is ported to integration after every wave; the seed is edited on feat and E2E runs on integration.

### Open questions for the owner

They do not block the build; the defaults above apply until they are answered.
1. What makes up an RTT cycle (which tasks, sessions, and possibly quizzes or lessons)?
2. Should an excused absence count as attended?
3. Should late joiners be exempt from required sessions held before they enrolled?
4. Should the rest of the profile be minimised after the 90 days?
5. Is an old verified consent still valid on re-enrolment after its original was deleted?
6. Should programme admins be scoped to their programmes (BQ-29)?

Raised by the acceptance test of 29 Oct (`D:/GML/.tmp/uat/UAT-REPORT.md`) and the security review; the options are in `approved-rules/PLAN.md` section 17.1:

7. May the admin who filed a first paper consent form also verify it (UAT M7)? Today she may, and demo step 1.3 does it; she may also verify a correction she uploaded, which G item 1 says another admin does.
8. Should a blank form entered on a teacher's behalf say so, as the filled one does (OBS-D2)?
9. Should attempt 2 start with attempt 1's answer filled in (ASC-D2)? Today it starts empty.
10. Should marking a session that has not happened yet warn (SET-D6)? Today it is allowed, and such marks count only once the session is held.
11. Should the demo schools get a school type, so the trainer-certification warning can be shown both firing and not (TR-D10)?
12. Should the audit log keep showing administrators an unsent plan's subject, grade and term (known low a)?

### Known lows left open

None blocks `approved-rules/PLAN.md` 9.4. Each is in PLAN section 17.2 with what closing it needs: (a) the audit log shows administrators an unsent plan's subject, grade and term (question 12); (b) name folding ignores invisible format characters and Unicode composition; (c) a kept login's generic WhatsApp clips from her teacher days stay reachable to her by id; (d) a NUL in a grid CSV link-name or duplicate-key cell gives a generic error for the whole file (nothing is written); (e) the catalog check does not look for required triggers; (f) `_post/027` was edited in place before release, so a scratch or demo database that applied an earlier one needs a reset; (g) `feat/programme-foundation` alone keeps two UAT lows that only the integration branch fixes (L-43); (h) the lows the UAT fixes left; (i) two cosmetic faults the post-fix re-check found (one of them the UAT's RL-D9, seen again).

## Earlier proposals (superseded or settled by the table above)

Kept for the record. The owner answer column points to the approval that settles each one.

| BQ | Question | Proposed default | Owner answer |
|---|---|---|---|
| BQ-02/03 | Is every teacher an RTT participant? Do intake cohorts exist? | Every active `teachers` row is enrolled in the default cohort `RTT-ALL`; inactive teachers become `withdrawn`. No intake cohorts until GML defines them | Approved with changes: AP-A |
| BQ-05 | Posting years | Calendar years. A shared transfer year (2023–2023, then 2023–) is allowed. A grid or CSV school edit counts as a transfer with years assumed and badged. Earliest year is 1970 | Approved: AP-B |
| BQ-09 | After a transfer, keep RTT content started elsewhere? | No: content follows the current place, as today. All history stays visible on the profile | Changed: AP-B (started learning stays open) |
| BQ-13 | Volunteer capabilities | Exactly the duty assigned (trainer, assistant, observer or support). No volunteer-only capability | Approved: AP-F |
| BQ-14 | Trainer scope | The cohort, or the whole programme when no cohort is set. Trainers see the cohort roster through the restricted projection. One duty per person per session | Approved: AP-F |
| BQ-16 | Who marks attendance; edit window | Trainers, including indigenous trainers. Assistants are read-only. Seven days after the session; admins any time | Changed: AP-D (administrators only) |
| BQ-17 | Who reviews submissions | Admins in the MVP. Trainer review stays off until approved. "Changes requested" allows resubmission with no limit | Changed: AP-E (administrators and assigned trainers) |
| BQ-18 | Certification rules | Awarded by programme or super admins. No expiry unless `valid_until` is set. Evidence optional. Revocation removes future session duties only. "Government teacher from Ladakh" is a warning, not a block | Approved: AP-F |
| BQ-20 | Inactive teacher or mentor record, but live duties | Deny only that record's surfaces. Lock the whole login only when no live grant remains | Approved: AP-C |
| BQ-22 | No email | Anyone who signs in needs an email (BD-1). People without one can have a profile and enrolment, but cannot be allocated as staff until they have a login | Approved: AP-I |
| BQ-23 | ASCEND profile semantics | "NA to all" means institution is optional for everyone. Designation is a controlled list (ZEO, ZRP, Principal, Headmaster, DIET staff, Other + text). State/UT is a national list, with RTT views filtered to partner geography. ZEO and ZRP may attach to a zone with no school | Designation changed to free text; institution optional approved: AP-H |
| BQ-24 | Consent | Flag only, not blocking. Per programme. PDF, JPEG or PNG up to 9 MiB. Viewers are the participant and admins. Erasure follows the runbook. Retention period: **needs legal review (DPDP Act 2023)** | Retention set as target policy, behind a legal gate: AP-G |
| BQ-25 | Completion criteria | An admin records completion, with indicators shown. No automatic rule | Changed: AP-J (automatic, configurable) |

**BQ-20 and the WhatsApp webhook.** Built as approved (AP-C): one rule, `effectiveRole` (`apps/web/src/lib/training/access.ts`), decides what a login is now, for `auth()`, sign-in and the WhatsApp sender lookup (`resolveSender`). A teacher or mentor whose own record is inactive acts as `member` while a programme role not over or an active ASCEND participant profile (any enrolment status) remains, and is locked when none does; a `member` is locked only once every responsibility she held has ended (a new login, or one whose only role starts later, stays open). A responsibility ends when the role is revoked, passes `valid_to` or loses its certification (an indigenous trainer), or when the profile is deactivated. Programme roles are revoked, never deleted: the `programme-staff` grid refuses a delete and points to Revoke (L-3, c2208f7), so a role an administrator ends always counts as held. Only a row deleted outside the grid (raw SQL), or a deleted ASCEND profile, counts as never held: a member whose only responsibility it was stays open, with Home, Inbox and Settings. On WhatsApp a kept login is a sender with role `member` (credited, the clip attached to nothing) and a locked login is no sender (uncredited; the clip is kept as a generic video, admin-and-sender only, as for an unknown number).

The other BQs (`plan.md` §H.2) do not block the MVP; the defaults in `plan.md` apply until answered.
