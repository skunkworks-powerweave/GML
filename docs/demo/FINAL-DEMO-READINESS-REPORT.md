# GOLDENMILE LMS — FINAL DEMO READINESS REPORT

29 October 2026: the final verification of the owner's approved rules (AP-A to AP-M), after the security review's fixes and an acceptance test of every feature. Spec 172 (RTT + ASCEND programme foundation) and the frontend redesign, integrated on local branches. Nothing has been pushed, merged into `main`, deployed, or run against the production Supabase project. The report of 20 October follows, kept for the record.

## Final verification (V), 29 October 2026

The full record, with every log path, is `specs/172-programme-foundation/test-evidence.md`, "Final verification (V)". The decisions behind it are `specs/172-programme-foundation/approved-rules/PLAN.md` section 17 (L-27 to L-43).

### Verdicts

| Question | Answer | Why |
|---|---|---|
| **Local demo readiness** | **YES** | On integration **e77bf2f**: every check of PLAN 9.1 passed on both final commits; the browser suite passed 119 of 119 twice, each time from a fresh reset, on real Supabase Auth and Storage running locally; the acceptance test's critical defect and its four before-the-demo mediums are fixed and were checked again on screen. The demo script's corrections are in this document set (DOC-F part 2), which reaches the integration checkout with the lead's next P6 merge: present from that checkout. Synthetic data on this machine only |
| **Real-service staging demo readiness** | **NO** | No hosted staging environment exists (P0-02). The demo runs on real Supabase Auth and Storage, but in a local stack on this machine |
| **Production readiness** | **NO** | Nothing is pushed or released. PLAN section 8's external approvals are all open, IT has not run the catalog check on production, nothing was rehearsed on a copy of production, CI has never run, twelve questions wait for the owner, and the acceptance test's ten open mediums wait for a decision on which come first (section 10 below) |

### 1. The final commits

| | Branch | Commit | Where |
|---|---|---|---|
| **Final integrated commit (the demo)** | `integration/redesign-programmes` | **e77bf2f** | local only |
| Feature branch (spec 172 without the redesign) | `feat/programme-foundation` | **b515574** | local only |

Integration is the feature branch plus the redesigned screens, and two acceptance-test fixes that touch only those screens (the Go home button and the Create account form, task/uat-ui; PLAN L-43).

### 2. How the final verification ran

- **The security fixes first (28 and 29 Oct).** The security review of everything built since 23 Oct (gate 9) found seven faults, four medium and three low; all are fixed, reviewed and checked again (SX-SQL, SX-ONB, SX-ID, SX-SCOPE: merges 6a7215b, 35826ac, d24eac2, b5f9524). A second review of those fixes found two lows and no medium.
- **Attempt 1** (feat 198577a, integration 9788498): feat passed; integration's behaviour runs had seven failures, one a test that borrowed another test's data (fixed in 81abba0, not a product fault) and six crashes when the machine ran out of memory. Not counted.
- **Attempt 2** (feat 81abba0, integration 70b137b): feat passed; the computer was restarted part way through integration. Not counted.
- **The acceptance test** (integration 70b137b, section 6): testers used every feature as real people would.
- **The counted run** (feat b515574, integration e77bf2f), after the acceptance test's fixes: sections 3 to 8.

### 3. Checks on the final commits (PLAN 9.1)

Each branch on a clean checkout, against fresh local databases. No check failed and nothing was rerun.

| # | Check | feat **b515574** | integration **e77bf2f** (the demo) |
|---|---|---|---|
| 1 | Migrations on an empty database, then a second run that must apply nothing | PASS | PASS |
| 2 | Catalog check: schema manifest, RLS on every table, no public policies, API grants or PUBLIC EXECUTE, 9 invariants | PASS, manifest match, every invariant 0 | PASS, manifest match, every invariant 0 |
| 3 | Typecheck (4 packages), lint, production build (the placeholder `DATABASE_URL` CI uses) | PASS, 0 warnings | PASS, 0 warnings |
| 4 | Governance and permission rules; scripts | 1,708 tests: 1,706 pass, 0 fail, 2 skip; 145 / 145 | 1,712 tests: 1,710 pass, 0 fail, 2 skip; 145 / 145 |
| 5 | Behaviour tests on real Postgres, three runs in a row | 3 x (1,912 tests: 1,882 pass, 0 fail, 30 skip) | 3 x (1,952 tests: 1,922 pass, 0 fail, 30 skip) |
| 6 | Upgrade check from production's code (`origin/main`): migrated twice, existing rows kept, equal to a fresh schema, the old tests pass on it | PASS, 47 / 47 | PASS, 47 / 47 |
| 7 | Rehearsal of enrolling existing teachers in RTT | PASS on seeded data: 10 active teachers, 10 enrolled; two runs change nothing | not applicable |
| 8 | Static checks (no attendance-marking capability; consent deletion off in every shipped configuration; no password in any audit row, report or log) | PASS | PASS |
| 9 | Security review | met: 7 findings fixed; 2 lows from the second review, 1 fixed and 1 open | not applicable |
| 10 | Browser E2E, twice | not applicable | **119 / 119, twice** |
| 11 | The new screens by hand, desktop and phone | not applicable | 12 of 12 views fit, no sideways scrolling |

**Skipped, and why:** 2 governance tests need runtime files under `workspace/`, which a clean checkout does not have; 25 video-transcode tests need ffmpeg, which is not installed on this machine (CI installs it); 4 worker-shutdown tests need SIGTERM, which Windows cannot send; 1 readiness check would reach the network.

**Not run anywhere:** CI (nothing is pushed), hosted staging, production, a copy of production's data.

### 4. Role by role (browser, real local Auth and Storage)

Every account signs in through the real login form, sees its own navigation, keeps its session on reload, is refused what it should not reach (pages and API), and signs out (specs 01 and 02, on a phone and on a laptop); then its journeys run. Every row passed in both runs.

| Role (demo account) | Journeys verified | Specs |
|---|---|---|
| Super Admin (`superadmin`) | Approves attempt 2; records Tashi's completion only with a reason; the cohort CSV, the reports and Home agree; creates a login; the Programmes panel's selector; the retention dry run; signs out | 01, 02, 03, 05, 06 |
| Programme Admin (`progadmin`) | Verifies consent; takes Webinar 1 and Reading comprehension attendance (minutes on an absent row refused); uploads Phuntsog's paper consent; finds Tsering's sent plan in Approvals; transfers Fatima (both postings and her started learning kept); the enrolment form's refusal; a new participant; a new teacher enrolled in RTT at once; Phuntsog's designation; turns Demo B's rule on, completes Sonam by a mark and revokes it; onboards three rows | 01, 02, 03, 04, 05, 06 |
| Teacher (`tsering`) | RTT phase and subjects, the Join link, My teaching, her observation cycle; sends her unsent plan; sees the attendance the admin took; her draft is hidden from the mentor, the observer and the admin | 01, 02, 04 |
| Mentor (`anjali`) | Mentorship behind its password; logs a past meeting and sets its outcome | 01, 02, 04, 06 |
| Classroom observer (`observer`) | His four cycles | 01, 02, 04 |
| Trainer (`stanzin`, member) | Reviews Tashi's attempt 1 and requests changes; his three sessions; the read-only sheet; `/approvals` | 01, 02, 03, 06 |
| Assistant trainer (`deachen`, member) | His two sessions; a read-only sheet without consent status; `/attendance` refused | 01, 02, 03, 06 |
| Indigenous trainer (`rinchen`, teacher + certified) | Her webinar's sheet, read only and without her own row; its session material | 01, 02, 04, 06 |
| Volunteer (`karma`, member) | Observes Rinchen's webinar; five-part feedback, read-only once sent; the material page is not found for her | 01, 02, 04, 06 |
| ASCEND participant (`tashi`, member) | Consent upload; task draft, file, answer, link, send; attempt 2; her own designation; state kept after reload and a fresh sign-in | 01, 02, 03, 06 |
| Multi-role: teacher + ASCEND participant (`padma`) | Teacher pages plus My programmes | 01, 02, 04, 06 |
| Multi-role: mentor + RTT trainer (`iqbal`) | Mentorship plus Training, the CPA webinar's sheet | 01, 02, 04, 06 |
| Kept login (`dawa`, closed teacher record, RTT trainer) | Training only; the teacher's pages answer 403 | 01, 02 |
| Locked login (`nawang`, her only role revoked) | Sign-in refused in words | 02 |
| New member login, and an onboarded person | First sign-in lands on Settings; Training after a programme role; the onboarded person cannot sign in until an admin sets a first password | 05 |
| Signed out | Every area sends to sign-in; API 401 | 02 |

### 5. Browser E2E totals

Integration **e77bf2f**, production build, Playwright with Chromium, one worker, no retries, each run from a fresh `bash scripts/demo/up.sh --reset --no-app`.

| Project | Spec | Tests | Run 1 | Run 2 |
|---|---|---|---|---|
| phone (Pixel 7) | 01 roles | 14 | 14 pass | 14 pass |
| phone | 02 permissions | 18 | 18 pass | 18 pass |
| desktop (1366 × 900) | 01 roles | 14 | 14 pass | 14 pass |
| desktop | 02 permissions | 18 | 18 pass | 18 pass |
| desktop | 03 ASCEND journey | 15 | 15 pass | 15 pass |
| desktop | 04 RTT journeys | 14 | 14 pass | 14 pass |
| desktop | 05 administration and onboarding | 13 | 13 pass | 13 pass |
| phone-pages (Pixel 7) | 06 the journeys' screens on a phone | 13 | 13 pass | 13 pass |
| **Total** | | **119** | **119 pass, 5.7 min** | **119 pass, 5.4 min** |

No failures, skips or flaky tests. 119 is the 94 of 20 October plus the approved rules' journeys (PLAN 9.3).

### 6. The acceptance test and its fixes

Testers used every feature on integration 70b137b, on the local demo, and a second tester checked each problem (`D:/GML/.tmp/uat/UAT-REPORT.md`).

- **33 features:** 7 pass, 26 pass with issues, 0 fail. All 12 demo sections ran: 9 in full, 3 in part.
- **Defects:** 1 critical, 0 high, 14 medium, 69 low, 18 cosmetic; 14 reports turned out not to be faults.
- **The critical one (LC-D2):** a form sent from a page its sender could no longer use made the app pass the request back to itself for about five minutes, using up connections and memory for everyone. Fixed: a refused form now gets a normal page load (Forbidden, sign-in or Settings) (e4b1fc0, with a second test in 29fad53).
- **Fixed before the demo:** M1, the demo data had no RTT learning material; M2, a refused attendance save wiped every mark typed; M3, the onboarding report said "0 enrolled"; M4, a mentor's card called next week's meeting the last one, and "1 meetings"; "Teachers (3)" on an ASCEND sheet; and on integration the unreadable Go home button and the password left in the Create account form.
- **Waiting until after the demo, each open,** in the acceptance test's order (section 7, "Can wait"): data safety and rules: M6, M7, M8, M9, access D2; wrong figures: M10, M11, M12, M14; phone paths and layout: M5, RL-D1, OBS-D7, LC-D8, ONB-D3, ONB-D9, PL-01, OBS-D6, CNT-D9 and the phone cards' missing columns; the audit log and times: M13, SA-D7, CNT-D5; then the other lows, the cosmetic items and housekeeping.

**Each fixed defect, checked again on screen** (laptop and phone, after the final build):

| Defect | Result |
|---|---|
| LC-D2: a refused form loops | Fixed: the Forbidden page in about 0.2 s; signed out, the sign-in page; nothing saved; no connections piled up |
| M1: no RTT learning material | Fixed: Rinchen's session material shows the module, two lessons and the reading; Tsering's Home counts the open quiz, which she can take and pass |
| M2: a refused attendance save wipes the marks | Fixed: the marks stay as typed, the message names Phuntsog, nothing is saved; after clearing her minutes the save goes through |
| WT-05: "Teachers (3)" on an ASCEND sheet | Fixed: "Participants (3)", in Hindi and Bhoti too; an RTT sheet still says "Teachers" |
| M3: "0 enrolled" | Fixed: "1 created, 0 linked, 1 enrolled, 1 unchanged, 1 with errors"; the CSV report and the audit row agree |
| M4 and MEN-D4: a future "last" meeting; "1 meetings" | Fixed: "1 meeting" with no last date on a fresh demo; "2 meetings · last 26 Oct" after a held meeting |
| WT-09: the unreadable Go home button | Fixed: white on teal, 4.91:1, 6.91:1 hovered |
| WT-04: the password left in the form | Fixed: the form is empty after Create account |

### 7. The new screens by hand (gate 11)

| Screen | Persona | Laptop (1366 × 900) | Phone (Pixel 7) |
|---|---|---|---|
| The read-only attendance sheet | `stanzin` | fits | fits |
| `/approvals` | `stanzin` | fits | fits |
| Tashi's completion block on the cohort page | `superadmin` | fits (the Reason box's label is cut off, CMP-D3) | fits |
| Consent retention | `superadmin` | fits (the back link has no arrow) | fits |
| Onboarding and its report | `progadmin` | fits | fits; two report columns scroll inside their card |
| Tashi's designation | `tashi` | fits | fits |

No page scrolled sideways. Screenshots: `D:/GML/.tmp/v-handcheck-uf/`. The hard-coded "PDF" tag on every RTT reading, already listed by the acceptance test (RL-D9), shows again on the new seeded web link. The one new fault is cosmetic: the retention page's back link has no arrow.

### 8. Exit criteria (PLAN 9.4)

| Criterion | Met | Evidence |
|---|---|---|
| Every gate of 9.1 on both final commits | Yes | Section 3. The backfill rehearsal used seeded data, not production's |
| E2E passes twice | Yes | Section 5 |
| No open critical, high or medium security finding | Yes | All seven review findings fixed; the open items are lows (PLAN section 17.2). The acceptance test's ten open mediums are product faults, listed in section 6 |
| The documents describe the result and nothing as released | Yes, once this set (`task/doc-f2`) and the product documents' part 2 (`task/doc-i2`, e8a9cd9 and d6af758) are both merged | Until then the integration branch's feature list still has out-of-date status lines (WT-14); the product documents' part 2 rewrites them |
| PLAN section 8's items listed as open | Yes | Section 9 |

### 9. Open items

- **Questions for the owner (twelve, `specs/172-programme-foundation/decisions.md`).** The six from the build (an RTT cycle, excused absences, late joiners, minimising a profile after 90 days, an old consent after its original is deleted, programme-scoped admins), and six from the acceptance test and the security review: may the admin who filed a first paper consent form verify it (M7; demo step 1.3 does it); should a blank form entered on a teacher's behalf say so (OBS-D2); should attempt 2 start with attempt 1's answer (ASC-D2); should marking a future session warn (SET-D6); should the demo schools get a school type (TR-D10); should the audit log keep showing admins an unsent plan's subject, grade and term. The options are in PLAN section 17.1. None blocks the demo.
- **Known lows** (PLAN section 17.2; none blocks the exit criteria): the audit log's view of unsent plans; invisible characters in names; a kept login's old generic WhatsApp clips; a hidden null character in a data table's CSV; the catalog check does not look for triggers; `_post/027` edited before release; the feature branch's two unfixed acceptance-test lows; the lows the fixes left; two cosmetic faults.
- **The acceptance test's can-wait list** (section 6).
- **External approvals (PLAN section 8), all open:** the owner's approval to migrate production (which enrols every active teacher in RTT); hosted staging and real-service E2E (P0-02); push, CI, merge and deploy (P0-01, P0-03, P0-05, P0-09); GML's retention policy and a legal review before any consent original is deleted; reviewed Hindi and Bhoti (Tashi); e-mail delivery for activation; deleting DR copies after a retention run; GML's definition of an RTT cycle; programme-scoped admins (BQ-29).

### 10. What a release still needs

1. The external approvals above, starting with what a merge to `main` deploys (P0-01) and a hosted staging (P0-02).
2. IT's read-only catalog check on production (P0-06), expecting `appFunctionsExecutableByPublic` at 4 before the release, and the RTT backfill preview the owner must see.
3. A rehearsal on a restored production dump, then the owner's written approval to migrate production (`specs/172-programme-foundation/release-runbook.md`).
4. A first CI run, once the branch may be pushed.
5. The owner's answers to the twelve questions, or acceptance of the defaults built.
6. A decision on which of the acceptance test's open mediums (M5 to M14) and lows are fixed before release, and the known lows recorded or closed.
7. The release itself, by the runbook, in a window with a CSV freeze and a fresh backup.

### 11. State at handover (29 October, 19:33 IST)

- Integration e77bf2f was built, and the demo data was reset fresh at 19:32 IST (`D:/GML/.tmp/uat/reset-20261029-193250.log`). On this machine the app runs on port 3101, because another project holds port 3000; the runbook's commands use 3000. Here, reset with `bash scripts/demo/up.sh --reset --no-app`, then serve the existing build on 3101 (`PORT=3101`, `APP_URL=http://localhost:3101`), as the E2E runs did. Never stop what listens on 3000.
- The passwords are in `workspace/demo/accounts.json` of `D:\GML\gml-integration` (git-ignored), written by that reset.
- Before presenting: the checklist in `docs/demo/RUNBOOK.md`, "Before presenting".

## The report of 20 October (kept for the record)

Everything below is the report of 20 October, before the owner's approvals were built. Its section 6 ("Business decisions waiting for you") was answered by the approvals AP-A to AP-M of 23 October (`specs/172-programme-foundation/decisions.md`); its commits, checks and counts are superseded by the final verification above.

## Verdicts on 20 October

| Question | Answer | Why |
|---|---|---|
| **Local demo readiness** | **YES** | All ten DEMO READY criteria are met (section 10). Every mandatory check passed on the final commits, and the browser suite passed 94 of 94 twice, each time from a fresh reset, on real Supabase Auth and Storage running locally. Synthetic data on this machine only |
| **Real-service staging demo readiness** | **NO** | No hosted staging environment exists (P0-02). The demo runs on real Supabase Auth and Storage, but in a local stack on this machine |
| **Production readiness** | **NO** | Phase 0 gates are open (what a merge deploys, staging, PR #23, a production catalog check); 23 business rules await your decision; the hi/bo translations are unreviewed; nothing has been rehearsed on a copy of production |

## 1. The final integrated commit

| | Branch | Commit | Where |
|---|---|---|---|
| **Final integrated commit (the demo)** | `integration/redesign-programmes` | **185389f** | local only |
| Feature branch (spec 172 without the redesign) | `feat/programme-foundation` | **1238ed4** | local only |
| BQ-20 proposed default (waits for you) | `task/bq-20-proposed` | 16d0d4b | local only, not merged |

The integration branch is the feature branch plus the redesigned screens. The original redesign worktree (`D:\GML\gml-redesign`, branch `redesign/integration`) was not touched. The checks in section 3 ran on integration **dfe3fbf** and feat **8ea917a**. The commit that adds this report changes Markdown files only (this report, the test evidence, the ledger and one tip in the demo script); governance was rerun on it.

## 2. What was implemented and verified in this sprint

All of it is covered by regression tests that fail without the fix. "Verified" means those tests and the browser suite pass on the final commits, on local services.

**Security and data integrity (P0)**
- **Assignment self-approval closed.** Nobody decides an approval she sent, or her own observation cycle or teach-back; such requests leave her queue and badge (SEC-3).
- **No self-review for consent, completion or attendance.** An admin who is also the participant cannot verify or reject her own consent form or record her own completion, and nobody marks her own attendance, admins included (SEC-7).
- **Verified-consent replacement closed.** A participant cannot replace a form that has been received or verified, and can file one only under a programme she is enrolled in (SEC-4).
- **An enrolment's person is fixed once it has records** (attempts, marks, phases) or is closed, so records and evidence files cannot pass to someone else (SEC-6).
- **A task's cohort, programme and review rule are fixed once attempted** (DB-9), plus the database integrity follow-ups DB-1 to DB-8.
- **Server-side role checks** on the login pickers (SEC-3) and the enrolment kind rule (a teacher for RTT, an ASCEND participant for ASCEND).
- **BQ-20 multi-role conflict.** The proposed default is built and reviewed on its own branch, waiting for your decision; today's behaviour (an inactive record locks the whole login) is unchanged on the demo branch.
- The final security review found no critical or high issues; its medium and low findings are fixed.

**Workflows (P0)**
- Enrolments for both programmes, from the grid and CSV; multi-role accounts (teacher plus ASCEND participant, mentor plus trainer, teacher plus indigenous trainer); participant management with paper consent for people without a login; training sessions with staffing and certification; attendance with webinar minutes; assignments with review, changes requested and resubmission; consent upload, verification and the document store; completion with indicators; programme reports and CSV exports that reconcile with each other and with Home.
- Teacher transfers that keep posting history; mentoring meetings with soft cancel and correct counts.
- First sign-in with an administrator-set password goes straight to Settings; the grid names a refused field by its label and keeps the form's choices.

**Integrated frontend (P0)**
- The redesign and spec 172 merged on `integration/redesign-programmes`: Home items for members and multi-role teachers, the admin Programmes panel with a programme selector, Training and My programmes in the navigation, the ASCEND subtitle. Verified in a real browser by the E2E suite, not by typecheck alone.

**Demo infrastructure**
- `scripts/demo/up.sh` and `down.sh` start a disposable local Supabase stack (`gml-demo`) beside the existing one, migrate, seed 12 synthetic accounts and the ASCEND 0.1 cohort, build and serve the app.
- `docs/demo/RUNBOOK.md` and `docs/demo/DEMO-SCRIPT.md` (a 45-minute walkthrough, every step covered by the browser suite).
- The Playwright suite in `tests/e2e`: 01 roles, 02 permissions (phone and desktop), 03 ASCEND, 04 RTT, 05 administration (desktop), 06 the journeys' screens on a phone.

The requirement-by-requirement status of all 93 traced requirements stays in `specs/172-programme-foundation/readiness-report.md`; this sprint's work is in the ledger, `specs/172-programme-foundation/tasks.md` ("Demo sprint").

## 3. Checks on the final commits

Each branch was checked out frozen (detached, clean) and run against fresh local databases. No check failed and nothing was rerun.

| Check | feat **8ea917a** | integration **dfe3fbf** (the demo) |
|---|---|---|
| Migrations on an empty database, then a second run that must apply nothing | PASS | PASS |
| Catalog check (schema manifest, RLS on every table, no public policies, no API grants, 4 invariants) | PASS, manifest match, invariants 0 | PASS, manifest match, invariants 0 |
| Typecheck (4 packages) | PASS | PASS |
| Lint | PASS, 0 warnings | PASS, 0 warnings |
| Production build (with the placeholder `DATABASE_URL` CI uses) | PASS | PASS |
| Governance and permission rules | 1,668 tests: 1,666 pass, 0 fail, 2 skip | 1,672 tests: 1,670 pass, 0 fail, 2 skip |
| Scripts tests | 141 / 141 | 141 / 141 |
| Behaviour tests on real Postgres (includes the proxy and API role matrices, RTT regression, ASCEND workflows) | 293 files: 1,671 pass, 0 fail, 30 skip | 297 files: 1,710 pass, 0 fail, 30 skip |
| Upgrade check from production's code (`origin/main`, fcf6535): a seeded baseline migrated to the final schema twice; existing rows kept; the result equals a fresh schema; the baseline's tests pass on it | PASS (60 tables, 0 unexpected changes, 47 / 47) | PASS (60 tables, 0 unexpected changes, 47 / 47) |
| Browser E2E (section 5) | not applicable (the demo runs on integration) | **94 / 94, twice** |

**Skipped, and why:** 2 governance tests need runtime files under `workspace/`, which a clean checkout does not have; 25 video-transcode tests need ffmpeg, which is not installed on this machine (CI installs it); 4 worker-shutdown tests need SIGTERM, which Windows cannot send (they run on Linux CI); 1 readiness-route row needs Storage, skipped by design.

**Not run anywhere:** CI (nothing is pushed), hosted staging, production.

## 4. Role-by-role verification (browser, real local Auth and Storage)

Every role signs in through the real login form, sees its own navigation, keeps its session on reload, is refused what it should not reach (pages and API), and signs out; then its journeys run. "Phone" is a Pixel 7 viewport with a mobile user agent.

| Role (demo account) | Signed in, nav, reload, sign-out | Permissions matrix (pages and API) | Journeys verified | Phone |
|---|---|---|---|---|
| Super Admin (`superadmin`) | ✓ | ✓ admin areas shown; report CSV 200 | Approves attempt 2; records completion; cohort CSV, allocation CSV, reports and Home agree; creates a login; Programmes panel selector; sign-out locks everything | ✓ 01, 02, 06 |
| Programme Admin (`progadmin`) | ✓ | ✓ | Verifies consent; requests changes (a comment is required); uploads a paper consent; transfers a teacher (both postings kept); enrolment form refuses the wrong kind of person, in words; creates and enrols a new participant | ✓ 01, 02, 06 |
| Teacher (`tsering`) | ✓ | ✓ admin refused; Mentorship and Observation behind their section passwords | RTT phase and subjects, webinar Join link, My teaching, observation cycle; sees the attendance Rinchen took | ✓ 01, 02 |
| Mentor (`anjali`) | ✓ | ✓ | Pairings; logs a meeting, marks missed and held, counts follow | ✓ 01, 02, 06 |
| Classroom observer (`observer`) | ✓ | ✓ | Sees his four assigned cycles | ✓ 01, 02 |
| Trainer (`stanzin`, member) | ✓ | ✓ legacy areas refused | Only his three sessions; takes attendance with minutes; never on his own roster; minutes on an absent row refused, nothing saved | ✓ 01, 02, 06 |
| Assistant trainer (`deachen`, member) | ✓ | ✓ | Sees the sessions he assists; cannot take attendance (the sheet's address is refused) | ✓ 01, 02, 06 |
| Indigenous trainer (`rinchen`, teacher + certified) | ✓ | ✓ | Teacher pages plus Training; takes RTT webinar attendance, not on her own roster | ✓ 01, 02, 06 |
| Volunteer (`karma`, member, volunteer training observer) | ✓ | ✓ | Observes Rinchen's webinar; five-part feedback; read-only once submitted | ✓ 01, 02, 06 |
| ASCEND participant (`tashi`, member) | ✓ | ✓ | Consent upload (stored privately, opens again); assignment draft, evidence image, answer, link, send; feedback; attempt 2; approved; completion; state kept after reload and a fresh sign-in | ✓ 01, 02, 06 |
| Multi-role: teacher + ASCEND participant (`padma`) | ✓ | ✓ | Teacher pages plus My programmes | ✓ 01, 02, 06 |
| Multi-role: mentor + RTT trainer (`iqbal`) | ✓ | ✓ | Mentorship plus Training with the CPA webinar | ✓ 01, 02, 06 |
| New member login (created in the run) | ✓ first sign-in lands on Settings | — | Must choose her own password (a wrong current password is refused); the old one stops working; a programme role adds Training on her next page | — |
| Signed out | — | ✓ every area sends to sign-in; API 401 | — | ✓ |

Every row passed in both final runs. The behaviour suites add executed role matrices for every route and API handler (system roles plus an unknown sentinel role), run with a simulated Auth service.

## 5. End-to-end walkthrough results

Final integrated commit **dfe3fbf**, production build, Playwright 1.62.1 with Chromium 151, one worker, no retries. Each run started from `bash scripts/demo/up.sh --reset --no-app` (78 s and 73 s).

| Project | Spec | Tests | Run 1 | Run 2 |
|---|---|---|---|---|
| phone (Pixel 7) | 01 roles: sign-in, navigation, reload, sign-out | 13 | 13 pass | 13 pass |
| phone | 02 permissions: pages and API by role, signed out | 13 | 13 pass | 13 pass |
| desktop (1366 × 900) | 01 roles | 13 | 13 pass | 13 pass |
| desktop | 02 permissions | 13 | 13 pass | 13 pass |
| desktop | 03 ASCEND journey, start to finish | 12 | 12 pass | 12 pass |
| desktop | 04 RTT journeys | 10 | 10 pass | 10 pass |
| desktop | 05 administration and onboarding | 7 | 7 pass | 7 pass |
| phone-pages (Pixel 7) | 06 the journeys' screens on a phone | 13 | 13 pass | 13 pass |
| **Total** | | **94** | **94 pass, 5.4 min** | **94 pass, 4.9 min** |

No failures, skips or flaky tests, and no errors in the server logs. An earlier run on 185389f stopped on one stale assertion: the test still expected the generic refusal after the app had gained a specific sentence for minutes on an absent row. The fix is 8d4c4ff, and the runs above include it. After the last reset I also opened five screens myself (super admin and programme admin on desktop; Tashi, Stanzin and Padma on a phone). All rendered correctly with no sideways scrolling.

What the suite covers: onboarding, login, navigation, create and update in the data grids, authorization (pages and API), submissions, approvals, attendance, transfers, consent, reporting, logout; persistence after reload and after a fresh sign-in; desktop (1366 × 900) and phone (Pixel 7).

### Real and simulated, plainly

| Part | In these tests | Real or simulated |
|---|---|---|
| Browser | Chromium (Playwright) | Real |
| Web app | Production build of 185389f on http://localhost:3000 | Real |
| Sign-in | Supabase Auth (GoTrue v2.196.0) in the local `gml-demo` stack, with the app's access-token hook | **Real service, local** |
| File storage | Supabase Storage (v1.72.1) in the same stack, private buckets | **Real service, local** |
| Database | Postgres 17.6 (Supabase image), disposable, synthetic data | Real, local |
| Behaviour tests (1,600+) | Plain Postgres container and a **fake GoTrue** in the test harness | **Simulated auth**; real database |
| E-mail | Not sent; Mailpit would catch it | Simulated |
| Video transcoding (worker, ffmpeg) | Not started in the demo | Not covered |
| WhatsApp | Not connected | Not covered |
| Hosted staging, production | Not used | Not covered |

## 6. Business decisions waiting for you

Nothing below is approved. The demo shows today's behaviour. Each row gives the recommended default and exactly what approving it changes.

### 6a. Decisions that change code once you decide

| # | Decision | Recommended default | Built today | If you approve the default | If you choose otherwise |
|---|---|---|---|---|---|
| 1 | **BQ-20** An inactive teacher or mentor record whose person still has live programme duties | Deny only that record's pages; lock the whole login only when no live duty remains | **No.** Today an inactive record locks the whole login. The default is built and reviewed on the unmerged branch `task/bq-20-proposed` (16d0d4b) | Merge that branch. An inactive teacher who is still an indigenous trainer keeps Training and loses her teacher pages. Her WhatsApp clips then resolve as a member's and attach to nothing | Nothing to do; today's whole-login lock stays |
| 2 | **BQ-02/03** RTT enrolment backfill | Every active teacher enrolled in "All RTT participants"; inactive ones recorded as withdrawn; new teachers enrolled when added | **No.** The demo enrols four teachers by hand | Build F2-05: an idempotent backfill, an enrol-on-insert rule and tests (about 1–2 days). It runs once on production data at release. RTT tasks, completion and the participation card then cover every teacher | RTT enrolment stays manual, one teacher at a time |
| 3 | **BQ-16** Attendance correction policy | Trainers (indigenous trainers included) mark; assistants read only; trainers mark from the session's start until 7 days after it; admins any time | Partly: trainers mark and assistants cannot, but there is no window, so a session can also be marked before it has happened (as admins always could) | Add the window to the attendance guard, with tests (about half a day) | For example, letting assistants mark adds the marking right to the assistant duty |
| 4 | **BQ-23** ASCEND designations and profile rules | Designations ZEO, ZRP, Principal, Headmaster, DIET staff, Other; institution optional ("NA to all"); a national State/UT list, with RTT pickers limited to partner geography | Partly: profile shapes built; designations exist only as demo data; the RTT picker filter is not built | Add a migration that seeds the six designations, and the RTT picker filter (AS-04) | Admins keep their own list in the Designations table |
| 5 | **BQ-18** Indigenous-trainer certification | Awarded by programme or super admins; no expiry unless a "valid until" date is set; evidence optional; revoking removes future duties only; "government teacher from Ladakh" is a warning, not a block | All but the warning | Add the warning when staffing. It needs each school's government/private type filled in (TP-07) | A block instead becomes a database rule |
| 6 | **BQ-31** Draft lesson-plan privacy (DF-01) | Drafts private to their author, as the screen already promises teachers | **No.** The copy says only the author sees a draft, but admins, mentors and observers can read drafts | Narrow the queries in `lib/teaching/visibility.ts` and three pages, with tests. Mentors, observers and admins stop seeing unsubmitted plans | Change the copy to say who can read drafts |
| 7 | **BQ-40** Trainers opening the RTT content they deliver | No access until approved | As default | — | Build capability RT-21 (`subject.read` for staffed sessions), about 1–1.5 days |
| 8 | **BQ-39** Bulk onboarding | One login at a time in the MVP | As default | — | Build F2-07 (logins from selected roster rows, must-change password, linked and audited), about 1–2 days, plus a credential-handover runbook |
| 9 | **Dashboard programme filter** (AR-02 in the approved plan) | Keep: an admin-only Programmes panel on Home with a programme selector, showing the same figures as the reports | **Built** on the integration branch, ahead of your sign-off | Nothing to do | Remove the panel (one commit on the integration branch) |
| 10 | **Consent self-review scope** (SEC-7) | An admin who is also the participant cannot verify or reject her own consent form. Recording her own withdrawal, or a super admin erasing a form, stays allowed | As default | — | Refuse every change made by the participant's own login |
| 11 | **Completion through the data table** | Keep the Programme enrolments Status column as the admins' correction route, their own enrolment included; changes are audited. "Record as completed" already refuses one's own enrolment | As default (documented in `release-readiness.md`) | — | Pass the actor into grid validation and refuse one's own enrolment there too, about half a day |
| 12 | **Observation sign-off by the paired mentor** | A paired mentor may sign off a cycle even when she filled in its observer form herself (sign-off approves the teacher's cycle, not the mentor's form). The cycle's own teacher never can | As default | — | Refuse sign-off by whoever wrote the observer stage |
| 13 | **DB-9** Widening a task to all cohorts after attempts exist | Keep strict: once anyone has attempted a task, its cohort, programme and review rule are fixed; close it and set a new one | As default | — | Allow widening to "all cohorts", which strands nothing |

### 6b. Built to the proposed default, needing sign-off only

| BQ | Proposed default, as built |
|---|---|
| BQ-05 | Posting years are calendar years; a shared transfer year is allowed; a grid or CSV school edit counts as a transfer |
| BQ-09 | After a transfer, RTT content follows the teacher's current place; all history stays on her profile |
| BQ-13 | A volunteer can do exactly the duty assigned, nothing volunteer-only |
| BQ-14 | A trainer's scope is the cohort, or the whole programme when no cohort is set; one duty per person per session |
| BQ-17 | Programme and super admins review submissions; "changes requested" allows unlimited resubmission; trainer review stays off |
| BQ-19 | Training observations are read by admins and the observer, not yet by the observed trainer |
| BQ-22 | Everyone who signs in needs an e-mail; people without one can have a profile and enrolment, but cannot be staffed |
| BQ-24 | Consent is a flag, not a block; per programme; PDF, JPEG or PNG up to 9 MiB; seen by the participant and admins only. **Retention needs legal review (DPDP Act 2023)** |
| BQ-25 | An admin records completion; the indicators warn and never decide |
| BQ-48 | The redesign's "Programmes" menu item (observation and mentorship) is renamed "Observation & mentoring"; "Programmes" now means RTT and ASCEND |

### 6c. Infrastructure and release approvals (yours or IT's)

| Item | State | What it blocks |
|---|---|---|
| **P0-01** What a merge to `main` deploys (Jenkins "GML-Staging") and who owns rollback | Not confirmed | Any push. Nothing has been pushed |
| **P0-02** A hosted staging environment (its own Supabase project, host and domain) | Does not exist | The real-service staging demo, and any rehearsal of the migrations on a copy of production |
| **P0-03** Merging PR #23 (one database pool per process) | Open; yours to merge, since a merge deploys | Production release |
| **P0-06** Read-only catalog check against production | Not run; IT runs it | Knowing the production schema before migrating |
| Hindi and Bhoti review | Machine-drafted, unreviewed (`docs/i18n-review/`) | Release to hi/bo users |
| Merge to `main`, deploy, any production Supabase change | Not done; needs your explicit approval | Production |

## 7. Defects closed and remaining risks

**Closed in this sprint (each with a regression test)**

| Defect | Severity | Fix |
|---|---|---|
| A login could approve its own request (assignments, teach-back, observation sign-off) | High | SEC-3, 187078f, 82e3ab6, 621a96b |
| A participant could replace a verified consent form | High | SEC-4, 61a60c7, f9ca409 |
| BQ-20 proposal: a kept, deactivated mentor kept staff scope | High (on the proposal branch) | Fixed on `task/bq-20-proposed` (48aabdb, 16d0d4b) |
| A trainer could mark her own attendance | High | FLOW-4, dca5dac |
| Changing an enrolment's person handed its records to someone else | Medium | SEC-6, d0efc4b, 4b6ea6c |
| Changing a task's cohort or review rule after attempts stranded them | Medium | DB-9, d0efc4b |
| An admin could verify her own consent, record her own completion, mark her own attendance | Low–Medium | SEC-7, 6922740 |
| The observation cycle's own teacher, also an admin, could sign it off | Medium | 621a96b |
| First sign-in left `/dashboard` in the address bar over the Settings page | Low | ea9ebed |
| The grid's refusal named a field by its key ("teacherId: …") and the form dropped its choices | Low (demo-visible) | b3c9523 |
| E2E checks that could not fail (wrong password, figures by substring) | Medium (test quality) | 6c81b6c |
| Database follow-ups (stranded marks, lock order, migration lock timeout, purge order) | Medium | DB-1 to DB-8 |

**Found and fixed during the final verification**
- ea9ebed folded the safe redirect into a ternary, which broke a governance rule; fixed in b3c9523 before the gates ran.
- A stale E2E assertion: fixed in 8d4c4ff.
- The final review's four low findings:
  - two checks that could pass trivially: fixed in 8d4c4ff;
  - the per-save note on the SEC-6 rule and the test-project chain: documented in 8ea917a.

**Remaining risks**
- **Unapproved business rules** (section 6). The demo shows today's behaviour, including BQ-20's whole-login lock and drafts readable by staff (BQ-31).
- **No hosted staging and no production rehearsal.** The migrations (0044–0050 and `_post/018`–`022`) have run only on local databases and an upgrade check from production's code (`origin/main`, fcf6535); production's actual schema has never been checked (P0-06).
- **Deploy path unknown** (P0-01): what a merge to `main` deploys is still unconfirmed, so nothing is pushed.
- **Translations.** Hindi and Bhoti strings are machine-drafted and unreviewed (about 1,030 Hindi leaves listed in `docs/i18n-review/`).
- **Rare races documented, not closed:** a phase record racing a person change (SEC-6 residual) and one retryable deadlock pair (DB-5 residual), both in `release-readiness.md`.
- **The admin correction route:** an admin can still set her own enrolment's status in the data table (audited), by design pending decision 11.
- **Cosmetic:** the grid's validation and database-error summaries still name a field by its key (for example "code: already exists"); only the rule refusals were changed. `next start` prints a warning under `output: standalone`; it works.
- **Not in the demo:** video transcoding, WhatsApp, e-mail delivery, backups.

## 8. Starting the demo

From a clone of `integration/redesign-programmes`, with Docker Desktop running and `pnpm install` done:

```bash
bash scripts/demo/up.sh --reset
```

This starts the local `gml-demo` Supabase stack (ports 56420–56424, beside any other local stack), migrates, seeds the synthetic data, builds the app and serves it on http://localhost:3000. Reset before every presentation; it takes about two minutes plus the build. The passwords are generated on each reset and written only to `workspace/demo/accounts.json` (git-ignored).

```bash
bash scripts/demo/down.sh          # stop, keep the data
bash scripts/demo/down.sh --wipe   # stop and throw the data away
```

Browser tests, on a fresh reset:

```bash
bash scripts/demo/up.sh --reset --no-app
```

then build and start the app (RUNBOOK, "Browser tests") and run `pnpm test` in `tests/e2e`. Full details: `docs/demo/RUNBOOK.md`.

**State at handover (20 October, 19:49 IST).**
- The demo data was reset fresh, and the `gml-demo` stack is running and healthy.
- The app is stopped and port 3000 is free.
- Before presenting, run `bash scripts/demo/up.sh --reset` from `D:\GML\gml-integration`, which is checked out on `integration/redesign-programmes`. That run writes that checkout's `workspace/demo/accounts.json` with fresh passwords.
- The frozen checkouts `D:\GML\gml-programmes` and `gml-programmes-ci` were used only for the gate runs.

## 9. Demo accounts and example workflows

All addresses are `<key>@demo.gml.test`; passwords are only in `workspace/demo/accounts.json`. Synthetic people and data only.

| Key | Name | Role | Persona |
|---|---|---|---|
| `superadmin` | Demo Super Admin | super_admin | Super admin |
| `progadmin` | Demo Programme Admin | programme_admin | Programme admin |
| `tsering` | Tsering Dolma | teacher | RTT teacher, GMS Khaltsi; mentee of Dr. Anjali Bhatt |
| `anjali` | Dr. Anjali Bhatt | mentor | Mentor of five teachers |
| `observer` | Lobzang Tundup | observer | Classroom observer, cycles OBS-2026-001 to 004 |
| `stanzin` | Stanzin Dorjey | member | ASCEND trainer, ASCEND 0.1 |
| `deachen` | Deachen Angmo | member | ASCEND assistant trainer |
| `rinchen` | Rinchen Angmo | teacher | RTT teacher, GHS Leh; certified indigenous trainer |
| `karma` | Karma Yangzom | member | Volunteer training observer (RTT) |
| `tashi` | Tashi Palmo | member | ASCEND participant: ZEO, Nyoma zone |
| `padma` | Padma Lhamo | teacher | Multi-role: RTT teacher and ASCEND participant (headmistress) |
| `iqbal` | Prof. Iqbal Hussain | mentor | Multi-role: mentor and RTT trainer |

Also in the data, without a login: Phuntsog Wangyal, an ASCEND participant with no e-mail.

**Example workflows** (the full 45-minute script is `docs/demo/DEMO-SCRIPT.md`)
1. **ASCEND, start to finish:** Tashi sends her consent form and her School improvement plan → the programme admin verifies the form and requests changes → Tashi sends attempt 2 → the super admin approves it and records her completion → the cohort CSV, the reports and Home show the same figures.
2. **Training delivery:** Stanzin takes Webinar 1 attendance with minutes; Deachen, his assistant, sees the session but cannot mark it.
3. **RTT with an indigenous trainer:** Rinchen, a teacher and certified trainer, takes her webinar's attendance (she is not on her own roster); Karma, a volunteer, observes her and submits feedback.
4. **RTT regression:** Tsering's phase, subjects, teaching and observation cycle; Dr. Anjali logs a meeting; the observer sees his cycles.
5. **A transfer keeps history:** Fatima Bano moves from GMS Drass to GHS Kargil; her profile shows both postings and her RTT record.
6. **Onboarding:** the super admin creates a member login; the person must choose her own password first; a programme role adds Training on her next page.

## 10. DEMO READY checklist

| # | Criterion | Met | Evidence |
|---|---|---|---|
| 1 | All RTT and ASCEND journeys complete | Yes | E2E 03 (ASCEND, consent to completion), 04 (RTT), 05 (administration); behaviour suites |
| 2 | Every role verified | Yes | Section 4: twelve demo accounts, a newly created login, and signed-out visitors |
| 3 | Critical and high defects closed | Yes | None open. The final security review found no critical or high issues; the final review of the last changes: ready |
| 4 | Screens and navigation work | Yes | Navigation per role on phone and desktop (01); journey screens on a phone (06); no sideways scrolling |
| 5 | Writes persist and reports match | Yes | 03: reload and fresh sign-in keep the state; the cohort CSV, the reports, the cohort page and Home give the same figures (03, 06) |
| 6 | All mandatory checks pass on the same final commit | Yes | Section 3: integration dfe3fbf and feat 8ea917a |
| 7 | Reliable, documented startup | Yes | `up.sh --reset` ran cleanly ten times today (69–122 s); `docs/demo/RUNBOOK.md` |
| 8 | Demo script and synthetic accounts | Yes | `docs/demo/DEMO-SCRIPT.md`; twelve synthetic accounts (section 9) |
| 9 | Simulated-service limits documented | Yes | Section 5 ("Real and simulated"), RUNBOOK |
| 10 | Blockers listed, not described as completed | Yes | Sections 6 and 7 |
