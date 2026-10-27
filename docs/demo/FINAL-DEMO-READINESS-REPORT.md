# GOLDENMILE LMS — FINAL DEMO READINESS REPORT

20 October 2026. Spec 172 (RTT + ASCEND programme foundation) and the frontend redesign, integrated on local branches. Nothing has been pushed, merged into `main`, deployed, or run against the production Supabase project.

## Pending final verification (V)

Everything below this section is the report of 20 October. Since then the owner's approvals AP-A to AP-M (23 Oct) have been built on `feat/programme-foundation` (waves 1 to 5, to 6ae7e9e) and ported to `integration/redesign-programmes`; the demo script and runbook describe that build. This report is not yet updated for it: the final verification (V, `specs/172-programme-foundation/approved-rules/PLAN.md` section 9) will record here, with no figure given before it runs:

- the new date, and the final feat and integration commits;
- the three verdicts (local demo, real-service staging, production) and why;
- section 3's checks on both final commits, as PLAN section 9.1 lists them: migrate twice, the catalog check with the four new invariants, typecheck, lint, build, governance (186 to 191 included), scripts, the behaviour suite three runs in a row, the upgrade check, the backfill rehearsal on the upgraded baseline, the static checks, and the security review;
- section 4's role-by-role results, with the personas the approved rules added (`dawa`, a kept login; `nawang`, a locked one) and the changed journeys (administrators take attendance; Stanzin views it and reviews);
- section 5's browser E2E totals, twice from fresh resets, with the additions of PLAN section 9.3;
- the hand check of the new screens on desktop and phone (PLAN section 9.1, gate 11);
- section 6 rewritten: the business decisions of 20 October are now the owner's approvals (`specs/172-programme-foundation/decisions.md`), and six questions stay open there;
- section 7's remaining risks, with the external approvals of PLAN section 8 listed as open.

## Verdicts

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
