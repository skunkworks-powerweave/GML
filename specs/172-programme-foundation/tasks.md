# Tasks 172 — execution ledger

**Statuses:**
- NOT STARTED
- IN PROGRESS
- IMPLEMENTED (code done, local checks pass)
- TESTED (full required suites pass)
- VERIFIED (plus CI and staging evidence)
- BLOCKED (owner, IT or DevOps)
- DEFERRED WITH APPROVAL

Task definitions, dependencies and acceptance criteria are in `plan.md` §G.2. Evidence is in `test-evidence.md`.

**Branch:** `feat/programme-foundation`, worktree `D:\GML\gml-programmes`. It is based on `origin/main` `fcf6535`, with the open PR branches #23–#27 merged locally. Not pushed.

## Phase 0

| Task | Status | Notes |
|---|---|---|
| P0-01 DevOps R-1 (what a merge to main deploys) | BLOCKED (DevOps) | The Jenkins job is not visible from the repo |
| P0-02 Real staging | BLOCKED (IT) | |
| P0-03 Merge PR #23 | BLOCKED (owner: a merge to main deploys) | Merged locally into this branch |
| P0-04 Merge PRs #24–#27 | BLOCKED (owner) | Merged locally into this branch; #24 and #25 auto-merged cleanly |
| P0-05 Tag and branch protection | BLOCKED (owner and repo admin) | |
| P0-06 Read-only catalog check | IMPLEMENTED | `packages/db/scripts/catalog-check.ts` + `catalog-expected.json` + `tests/behaviour/catalog-check.test.ts`. Production run BLOCKED on IT |
| P0-07 Upgrade check (CI) | IMPLEMENTED | `scripts/upgrade-check.sh`, `packages/db/scripts/fingerprint.ts`, job `upgrade` in `test.yml`. Passes locally; CI not yet run (branch not pushed) |
| P0-08 Migration discipline | IMPLEMENTED | `tests/governance/test_182_migration_discipline.test.mjs`, `released-migrations.sha256`, ledger report in `migrate.ts` |
| P0-09 Release the redesign | BLOCKED (owner: push, merge, deploy) | |
| P0-10 Release runbook | IMPLEMENTED (draft) | `release-runbook.md`. Needs IT review |
| P0-11 Decision log | IN PROGRESS | `decisions.md`: the owner's approvals AP-A to AP-M (23 Oct), the decisions taken while implementing them (with the gate-9 security fixes, L-27 to L-31), twelve open questions for the owner (six from the build, six from the UAT and the security review) and the known lows left open (PLAN section 17) |

## R1 (security and role foundation)

| Task | Status | Notes |
|---|---|---|
| F1-01 Allow-lists instead of "not a teacher means staff" | IMPLEMENTED | `STAFF_ROLES` in `roles.ts`; `rttScope`, `repoScope` and upload titles use it. Test: `role-least-privilege` |
| F1-02 Remove `role ?? "teacher"` fallbacks | IMPLEMENTED | Layout, Sidebar, BottomTabs and /menu (with F1-06); admin users, the four /repo pages and settings (1d20cdb) fall back to `member`. Governance: `test_185` refuses a teacher fallback anywhere in `apps/web/src` (the public request form's default choice is the named exception). Holds on the integration branch too |
| F1-03 Allow-lists on legacy surfaces | IMPLEMENTED (partly) | Proxy: legacy prefixes (including `/gate`, and `/rtt` since 8f944f9) limited to `LEGACY_ROLES`; `/api/media/pdf` too; quickfind returns nothing to other roles. The shared observer-eligibility helper is skipped (no behaviour change; revisit in R4) |
| F1-04 `actorStatus` for every role | IMPLEMENTED | `auth.ts`: per-request read for every role, an inactive mentors row locks the login, and `mentorIdFor` filters active. Tests: `role-deactivation`; auth fixtures given profiles |
| F1-05 `recordAuditTx` | IMPLEMENTED | `lib/audit.ts`. Test: `audit-in-transaction` |
| F1-06 `member` enum value and nav entries | IMPLEMENTED | 0044 (ADD VALUE alone); `member` in shared `ROLES`; nav and tabs: Home, Inbox, Settings; labels in en/hi/bo; empty FTUX tour. The redesign (P0-09) must carry these entries when it lands |
| F1-07 Executed proxy and API role matrix (Sonnet) | IMPLEMENTED | `proxy-role-matrix` runs the real proxy per prefix for 6 roles + unknown role + signed out. `api-role-matrix` (5826d41) executes every exported handler of 37 route files (79 rows: 36 handlers, 36 405 stubs, 7 public) signed out and as each role; a route or method missing from its table fails it. `test_183` requires every handler to authenticate or be listed as public. `whatsapp-sender` covers the `member` sender (credited, attached to nothing, audited). `api/ping` is public: confirm or delete |
| F1-08 Registry `auditInTransaction` flag | IMPLEMENTED | Grid create/update/delete and per-row CSV audit inside the transaction for flagged entities. Test: `admin-audit-in-transaction` |
| DF-01 Draft privacy | IMPLEMENTED | AP-M: an unsent plan is its author's alone, admins included. Pages: M (48f8df1); admin grids hide it through `rowScope`: RG2 (abec9ae); `/repo/subjects` counts and `/repo/resources` subject lists fixed on the way: RS (85eccb2, L-4). Tests: `teaching-draft-privacy`, `admin-draft-plans-grid`, `repo-subject-counts`, `test_187` |
| DF-02 Upload tray final status (Sonnet) | IMPLEMENTED | `api/videos/[id]/status` + `WatchTranscode` in `UploadProgress.tsx`. Test: `upload-tray-status` |
| DF-03 Session delete with videos refused (Sonnet) | IMPLEMENTED | Async `guardMutation` (with db) at all call sites; `guard.sessionHasVideos` in en/hi/bo. Test: `admin-session-video-guard` |
| DF-04 Account approval links the roster row and keeps the phone (Sonnet) | IMPLEMENTED | `account-requests.ts`; links only on school + phone + name (b2dccf3, review finding SEC-1). Test: `account-request-approve` |

## R2 (programme spine)

| Task | Status | Notes |
|---|---|---|
| F2-01 Migration 0045: programmes, cohorts, programme-scoped phases, enrolments | IMPLEMENTED | 2da4900. Upgrade check PASS |
| F2-02 RTT surfaces RTT-only (Sonnet) | IMPLEMENTED | 6a123f2. Test: `programme-rtt-only` |
| F2-03 Registry entities for the spine (Sonnet) | IMPLEMENTED | 6a123f2. Test: `admin-programme-enrolments` |
| F2-04 `member` assignable; member dashboard | IMPLEMENTED | 7af7e0e. Test: `member-role` |
| F2-05 RTT enrolment backfill + enrol-on-insert | IMPLEMENTED | AP-A, task A (a086017): `_post/024` (enrol-on-insert and deactivation trigger, the teacher-delete guard, the repeatable `rtt_enrolment_backfill()`), `rttBackfillPreview` and two RTT invariants in `catalog-check.ts`. Tests: `rtt-enrolment-backfill`, `catalog-check`. Running it on production needs the owner's approval after IT's preview (`release-runbook.md`) |
| F2-06 Ledger check enforcing | IMPLEMENTED | 895e890. A foreign ledger row stops migrate before DDL. Test: `migrate-ledger`. IT must see `foreignLedgerRows: 0` from the production catalog check first |
| F2-07 Bulk login creation + credential runbook | IMPLEMENTED | AP-I, task I (9ecc86e): `/admin/programmes/onboarding` (one cohort, at most 200 rows, no passwords anywhere); the handover runbook in `docs/operations.md`. Tests: `ascend-onboarding`, `test_190`. An activation e-mail waits on IT turning e-mail on (`AUTH_EMAIL_ENABLED`) |

## R3 (posting history)

| Task | Status | Notes |
|---|---|---|
| RT-01..03, RT-07 Schema, triggers, backfill, transfer library, class links follow the school | IMPLEMENTED | 258ce45. Tests: `teacher-postings`, `teacher-transfer`. Upgrade check PASS. Grid, CSV and account-approval writes set `app.actor_id`, so trigger-made postings record who acted (506d351, DM-06; test `admin-teacher-postings`) |
| RT-04..06 Postings page, registry entity, profile card (Sonnet) | IMPLEMENTED | eeede0d. Test: `admin-teacher-postings` (10). Login email on the profile shown to admins and the teacher herself only (BQ-15) |
| RT-08 Content continuity after transfer | IMPLEMENTED | AP-B, task B (094993b): subjects she started stay open after a transfer or a correction (`lib/rtt/scope.ts`); the postings page card, the `/rtt` chip and `keptSubjectIds` in the audit rows. "Kept" means started and outside her current place (L-15, `decisions.md`). Test: `rtt-transfer-continuity` |

## R4 (training delivery, BD-4)

| Task | Status | Notes |
|---|---|---|
| RT-10, RT-12 Migration 0047 | IMPLEMENTED | ee9ef8f. Upgrade check PASS |
| RT-11 RTT readers RTT-only | IMPLEMENTED | ee9ef8f |
| RT-13 `_post/019` rules | IMPLEMENTED | ee9ef8f. Test: `training-delivery-rules` (6), incl. revoke-vs-staff races |
| RT-14 Capability map, per-request context, `requireCapability` | IMPLEMENTED | eeede0d. Tests: `training-access`, `test_184` |
| RT-15 Certifications entity + revoke action (Sonnet) | IMPLEMENTED | b2457e7. Test: `admin-certifications`. Who awards and expiry rules: BQ-18 |
| RT-16 Staffing entities (Sonnet) | IMPLEMENTED | b2457e7. Tests: `admin-programme-staff`, `admin-session-staff`, `admin-rtt-sessions`, `admin-db-errors-training`. Programme-role revoke page: a7fb71a, test `programme-role-revoke`. Allocation report (TA-09) on the cohort page and as an audited CSV: 5902a2e, 8436ceb, test `programme-allocation-report` |
| RT-17 Trainer attendance | IMPLEMENTED, then changed by AP-D | eeede0d, a93b143; no self-marking (dca5dac, review finding FLOW-4). Since task D (bec84f9) only GML administrators record and correct attendance; a trainer or an assistant reads her session's sheet (no edit window, BQ-16 settled). Tests: `rtt-attendance-marking`, `cohort-attendance`, `training-access`, `test_188` |
| RT-18 `/training` workspace | IMPLEMENTED | eeede0d. Test: `training-workspace` |
| RT-19 Merged nav | IMPLEMENTED | eeede0d, b2457e7 (My programmes). Test: `training-workspace` |
| RT-20 Training observation form | IMPLEMENTED | eeede0d. The calendar names the staffed trainers, not session notes (0a1a771, TA-01; test `rtt-calendar-trainers`). Readers beyond the observer and admins wait on BQ-19 |
| RT-21 Trainer access to RTT content | IMPLEMENTED | AP-F, task F1 (da2fce7): `/training/material/[sessionId]`, read only, for the `trainer` duty on an RTT session (`material.read`), narrowed to the session's module when it names one. Tests: `training-material`, `training-access` |

## R5 (ASCEND tracking)

| Task | Status | Notes |
|---|---|---|
| AS-01 Migration 0048 | IMPLEMENTED | c5b181e. Test: `ascend-schema`. Designations left empty (BQ-23); since AP-H the designation is free text (0051 and `_post/023`, task H 935ba4a), and the `designations` table and `designation_id` stay until a contract release |
| AS-02 `documents` bucket | IMPLEMENTED | c5b181e. BUCKETS, backup mirroring, health |
| AS-03 `/api/documents` | IMPLEMENTED | c5b181e, b2457e7. Test: `documents-api` (4) |
| AS-04 ASCEND entities (Sonnet) | IMPLEMENTED | b2457e7. Test: `admin-ascend-participants` (8). Task H (935ba4a): the designation is a free-text field, the designations grid is gone, and a participant edits her own on `/programmes/profile`. Tests: `admin-ascend-participants`, `admin-ascend-participant-detail`, `programmes-participant` |
| AS-05 Consent lifecycle + erasure runbook | IMPLEMENTED | b2457e7. Test: `consent-review`. Retention (AP-G), task G (8abf5c3): metadata, the expiry date, the dry-run page and a gated deletion that is off in every shipped configuration (`CONSENT_ORIGINAL_DELETION`); runbook in `docs/operations.md`. Tests: `consent-retention`, `test_189`. Turning deletion on needs GML's retention policy and a privacy and legal review (PLAN section 8) |
| AS-06 ASCEND admin overview + participant detail + login link | IMPLEMENTED | Overview and cohort page (AR-01); `/admin/programmes/participants/[id]` (3416682): profile, login (compare-and-set link, audited in its transaction), enrolments, consent state. Entry points: the cohort roster and the data table's "Open". Enrolment of a participant from the grid: 39a70df. Tests: `admin-ascend-participant-detail`, `admin-programme-enrolments` |
| AS-07 Cohort-session attendance | IMPLEMENTED | a93b143. Admins reach it from the sessions table (dca5dac, review finding FLOW-3). Test: `cohort-attendance`. Webinar minutes have no writer yet (FLOW-7, BQ-26) |
| AS-08 Participant view (Sonnet) | IMPLEMENTED | b2457e7. Test: `programmes-participant`. The staff PII projection (SC-02) is `lib/programmes/visibility.ts`, used by every non-admin staff sheet; staff never see an email (de226a3; test `staff-pii-projection`, field by field) |
| AS-09 Progress library (Sonnet) | IMPLEMENTED | b2457e7. Test: `programmes-progress` |

## R6 (assignments)

| Task | Status | Notes |
|---|---|---|
| AS-10 Migration 0049 + `_post/021` | IMPLEMENTED | 895e890. Test: `assignments` (3) |
| AS-11 Library + participant pages (Sonnet) + evidence files | IMPLEMENTED | b2457e7. Tests: `assignments`, `programmes-assignments` (7), `documents-api`. Admin grid for tasks: `assignments` entity (deaca1b), test `admin-assignments` |
| AS-12 Approvals handler, admin review | IMPLEMENTED | b2457e7. Audited in the transaction |
| AS-13 Trainer review | IMPLEMENTED | AP-E: the engine, badge and evidence (E1, d1370cd), the approvals pages (E2, 543d1dc), the reviews link on `/training` (F1, da2fce7). A trainer reviews only once an admin ticks "Reviews submissions" on her role. Tests: `approvals-trainer-review`, `approvals-queue`, `approvals-badge`, `documents-api`, `test_184` |

## R7 (completion, reports, mentoring)

| Task | Status | Notes |
|---|---|---|
| AR-01 Completion + cohort page | IMPLEMENTED | b2457e7. Test: `programme-completion`. Indicators warn, never block (BQ-25). Automatic completion (AP-J): rules in SQL and the nightly sweep (J1, cc23af1), the configuration grids (J2, 13e3c22; guards LA, 61343d5), the cohort page, reasons for both outcomes, revoke, recheck and the CSV (J3, 6994192), the participant's and the teacher's displays (J4, 6be2e8f). Off until an admin turns a rule on. Tests: `completion-rules-sql`, `worker-completion-sweep`, `admin-completion-rules`, `programme-auto-completion`, `programme-completion`, `test_191` |
| AR-02 Reports | IMPLEMENTED (part) | Cohort CSV report (BOM, audited). `/admin/programmes/reports`: programme x cohort x phase with programme, cohort, district and zone filters, and its filtered CSV (0b5ae9f, 8436ceb, 2fa4df0; test `programme-reports`, every figure against raw SQL). Not done: the dashboard programme filter, because the dashboard belongs to the pending redesign (P0-09) |
| AR-03 Participation card | IMPLEMENTED | b2457e7. Test: `teacher-participation` |
| AR-04 Migration 0050 | IMPLEMENTED | 895e890 |
| AR-05 Mentoring UI | IMPLEMENTED | b2457e7. Test: `meeting-notifications` (updated to soft cancel) |
| AR-06 Copy fixes | IMPLEMENTED (part) | Government-only and certification claims fixed in en/hi/bo help. The participant's consent wording is shown in English in every language (`lang="en"`, J4 6be2e8f, AP-K). The hi and bo strings stay machine drafts, not reviewed (GML's reviewer, Tashi) |

## QA

All QR-01..07 tasks need staging (P0-02) except QR-03 and QR-07.

| Task | Status | Notes |
|---|---|---|
| QR-03 Post-deploy invariants | IMPLEMENTED | 1e86723: `catalog-check.ts` invariants (one open posting per teacher at her school, programmes present, one participant per enrolment, no future duties under revoked roles); exit 1 on a broken one. The RTT-enrolment invariants are built (`activeTeachersWithoutRttEnrolment`, `inactiveTeachersWithOpenRttEnrolment`: task A, a086017), with `completionsLiveTwice` (S0, 39d38e9) and `designationsNotCarriedOver` (H, 935ba4a). The PUBLIC EXECUTE invariant is built: `appFunctionsExecutableByPublic` fails the check while PUBLIC may run any app function, and `_post/always/002` revokes it on every deploy (SX-SQL 3c8327b, merged 6a7215b; L-28). Production reads 4 there before this release and 0 after the first deploy (`release-runbook.md` steps 1 and 8). Tests: `catalog-check`, `function-privileges-every-deploy`, `test_191`. Not checked: that required triggers exist and are enabled (known low e, PLAN section 17.2) |
| QR-07 Release docs | IMPLEMENTED (part) | `release-readiness.md`, `release-runbook.md` |

## Demo sprint (19–20 Oct): completion, security, real-service demo

Each item: implemented by a Sonnet agent or the lead on a task branch, reviewed by an Opus reviewer, review follow-ups applied, merged into `feat/programme-foundation` and then `integration/redesign-programmes`.

| Item | Status | Notes |
|---|---|---|
| SEC-3 Self-review (approvals, teach-back, observation sign-off) | IMPLEMENTED | 187078f, 82e3ab6, 621a96b: nobody decides a request she sent or her own cycle; requests leave her queue and badge. Tests: `approvals-core`, `approvals-queue`, `approvals-badge`, `observation-signoff`, `teach-back-approval` |
| SEC-3 `userRoles` enforced on the server | IMPLEMENTED | c36f514: grid and CSV refuse a login of another role. Test: `admin-user-roles` |
| SEC-4 Consent replacement | IMPLEMENTED | 61a60c7, f9ca409: a participant cannot replace a received or verified form (her programme's or a general one) and files only under a programme she is enrolled in. Test: `documents-api` |
| SEC-6 An enrolment's person is fixed once it has records | IMPLEMENTED | d0efc4b, 2157707, 4b6ea6c (a closed enrolment too): `_post/022` trigger. Test: `admin-programme-enrolments` |
| SEC-7 No self-review for consent, completion, attendance | IMPLEMENTED | 6922740. Tests: `consent-review`, `programme-completion`, `rtt-attendance-marking`, `cohort-attendance` |
| FLOW-5 Enrolment takes its programme's kind of person | IMPLEMENTED | a4ac472, 82e3ab6 (workflow fixed once enrolled). Test: `admin-programme-enrolments` |
| FLOW-6 Admin uploads a paper consent | IMPLEMENTED | 518ebf1. Test: `admin-ascend-participant-detail` |
| FLOW-7 Webinar minutes | IMPLEMENTED | b32179c, f0215ae, ce7163f (own refusal sentence). Test: `cohort-attendance` |
| FLOW-11, FLOW-12, AS-06 lows, TA-09 low, plurals | IMPLEMENTED | b32179c, 97ecc9e, 518ebf1, 62b15c5, 30913fe |
| DB-1, DB-2, DB-4, DB-5, DB-7, DB-8/RTT-5, DB-9 | IMPLEMENTED | `_post/022`, migrate.ts lock_timeout, purge (c3df0e5..43dc6cd, b6f46d2, fd011f1, ce7163f, d0efc4b). DB-5 residual: one rare retryable deadlock pair (release-readiness.md) |
| RTT-1, RTT-6 Meeting counts; FLOW-9, FLOW-10; TP-07 | IMPLEMENTED | 2cdaea2, 2ef242f, 996a8d9, d8a7a7d, 97546bc |
| Sign-in to Settings for an administrator-set password | IMPLEMENTED | ea9ebed (found by e2e 05). Test: `auth-initial-password` |
| Integrated frontend: Home items for members and multi-role teachers, admin Programmes nav and panel with programme filter (AR-02 dashboard filter), ASCEND subtitle | IMPLEMENTED (integration branch) | 3c64c76, 1638659. Test: `dashboard-programmes`, `ui-redesign-nav` |
| BQ-20 proposed default | IMPLEMENTED (approved as AP-C) | Task C (323aec7): the three commits of `task/bq-20-proposed` rebased (c9692b1, 65a1dcc, 91805fe), then the approved rule (37ce296) and its review fixes (3aeaffc): one `effectiveRole` for `auth()`, sign-in and the WhatsApp sender. Tests: `role-deactivation-live-grants`, `proxy-kept-login`, `ui-nav-inactive-record`, `whatsapp-sender`, `test_186` |
| Local demo on real Supabase Auth and Storage | IMPLEMENTED | 8d507e2: `scripts/demo/` (gml-demo stack, up/down), `seed_demo.ts`, `docs/demo/RUNBOOK.md`, `DEMO-SCRIPT.md` |
| Browser E2E suite (Playwright) | IMPLEMENTED AND VERIFIED | d579297, 1fd4328, 6c81b6c, 7a74060, 8d4c4ff (integration): 01-roles, 02-permissions (phone and desktop), 03-ascend, 04-rtt, 05-admin, 06-phone-pages. 94 / 94 twice on dfe3fbf from fresh resets |
| Grid refusal names the field by its label; a refused save keeps its dropdown choices (found by e2e 05, demo step 1.4) | IMPLEMENTED | b3c9523. Tests: `admin-programme-enrolments`, `learner-class-consistency`, e2e 05 |
| Login keeps the literal safe redirect (governance test_005 caught ea9ebed's ternary) | IMPLEMENTED | b3c9523. Test: `test_005_authjs_credentials` |
| E2E review fixes: refused sign-ins wait for the refusal, first sign-in lands on Settings, exact Home figures, checks after reload, explicit project order | IMPLEMENTED (integration branch) | 6c81b6c |
| E2E 06: the journeys' screens on a phone, read only | IMPLEMENTED (integration branch) | 7a74060 |
| Demo docs current on both branches, naming the branch to run | IMPLEMENTED | 162a34f, 662ddd1, 1238ed4 |
| Final verification on the final commits | VERIFIED | feat 8ea917a, integration dfe3fbf: every gate passes (test-evidence.md, "Final verification for the demo") |
| Final demo readiness report | DONE | `docs/demo/FINAL-DEMO-READINESS-REPORT.md`: local demo YES; real-service staging NO; production NO |

## Approved rules sprint (from 23 Oct): AP-A to AP-M

The owner's approvals (`decisions.md`, "Approved by the owner, 23 October 2026") are built in waves. The plan is in `approved-rules/PLAN.md`, and the three area designs are beside it; where they differ, the plan wins. Each task: own branch and worktree, implemented, reviewed by an Opus reviewer, follow-ups applied, merged into `feat/programme-foundation` and then ported to `integration/redesign-programmes`.

Merge is the task's merge into `feat/programme-foundation` (`git log --first-parent`), with the task's own commits in brackets; each wave ended at its last commit on feat, the one the next wave branched from: acb788a (W1), 7dd585d (W2), 08e53f3 (W3), 1e9b479 (W4) and 6ae7e9e (W5). Tests are the files the task added (new) or changed: behaviour tests by name, governance tests as `test_1xx`. The lead ran each wave gate (migrate twice, catalog, typecheck, lint, build, governance, scripts, the behaviour suite serial and parallel, the upgrade check) after the wave's merges; the final numbers are V's (`test-evidence.md`).

| Wave | Task | Approval | Status | Merge (commits) | Tests |
|---|---|---|---|---|---|
| 1 | S0 One migration (0051) for every new column, check and table; `_post/023` designation text | A, E, G, H, J | DONE (W1 gate rerun after the 23 Oct Docker crash) | 39d38e9 (bad9a24, 4b9010b, 83573cd) | `programme-rules-schema` (new), `catalog-check`, `seed-after-purge` |
| 1 | L0 Every new locale key (en, hi and bo drafts) and audit-action row | all | DONE (W1 gate rerun after the 23 Oct Docker crash) | f50aeed (0ec6630, 73193a7) | No test file changed; `i18n-bundles` (parity, ICU arguments, script) and `test_125` cover it |
| 1 | C One login, many responsibilities (BQ-20 rebased, then kept and locked logins) | C | DONE (W1 gate rerun after the 23 Oct Docker crash) | 323aec7 (c9692b1, 65a1dcc, 91805fe, 37ce296, 3aeaffc) | `role-deactivation-live-grants`, `proxy-kept-login`, `ui-nav-inactive-record` (new), `proxy-role-matrix`, `whatsapp-sender`, `assignments`, `auth-session-cookies`; `test_186` (new), `test_127` |
| 1 | M Draft lesson plans private to their author (pages) | M | DONE (W1 gate rerun after the 23 Oct Docker crash) | 48f8df1 (e2354d1, 02062bc) | `teaching-draft-privacy` (new); `test_187` (new) |
| 2 | A RTT auto-enrolment, enrol-on-insert and the idempotent backfill (`_post/024`) | A | DONE (W2 gate green, one parallel-only test race fixed by the lead) | a086017 (ca5ef50, b428a0d, bb17381) | `rtt-enrolment-backfill` (new), `catalog-check`, `admin-programme-enrolments`, `teacher-participation`, `training-delivery-rules`, `programme-reports`, `seed-after-purge`; fixtures `_admin-fixture`, `_rtt-world` |
| 2 | D Attendance recorded and corrected by administrators only; trainers and assistants read | D | DONE (W2 gate green, one parallel-only test race fixed by the lead) | bec84f9 (ffa8612, bd924c6, 7f77e67) | `rtt-attendance-marking`, `cohort-attendance`, `training-access`, `training-workspace`, `staff-pii-projection`; `test_188` (new) |
| 2 | E1 Trainer review engine (approvals scope, badge, evidence); an active profile to hand in consent (L-2) | E | DONE (W2 gate green, one parallel-only test race fixed by the lead) | d1370cd (e03f4d8) | `approvals-trainer-review` (new, with `_review-world`), `approvals-badge`, `documents-api`; `test_184` |
| 2 | RG1 Grid: rules that know the acting admin; no self-completion through Status | J | DONE (W2 gate green, one parallel-only test race fixed by the lead) | 7df1fed (3f2d078, 7b4e9d0) | `admin-enrolment-rules` (new), `admin-user-roles` |
| 2 | DE Database sentences for the new constraints; the reviewer flag; programme roles revoked, not deleted (L-3) | E, J | DONE (W2 gate green, one parallel-only test race fixed by the lead) | c2208f7 (098d3ae, e98126d, a50c660) | `admin-db-errors-programme-rules` (new), `admin-programme-staff` |
| 2 | RS Repository subject counts and resource subject lists (L-4) | M | DONE (W2 gate green, one parallel-only test race fixed by the lead) | 85eccb2 (45d3a1d) | `repo-subject-counts` (new), `teaching-draft-privacy` |
| 3 | J1 Completion rules in SQL (`_post/025`), nightly sweep | J | DONE (lead merge fixes L-16) | cc23af1 (b300aff, 81efe78, 1283495) | `completion-rules-sql` (new), `worker-completion-sweep` (new); `test_191` (new) |
| 3 | RG2 Grid row scope: draft plans hidden from the admin grids; delete refusals in words (L-8); an active teacher keeps her RTT enrolment (L-9) | M, A | DONE (lead merge fixes L-16) | abec9ae (07704d0, 58b5d96, 58a6cbe, 8df9812, 5adbbee) | `admin-draft-plans-grid` (new), `admin-enrolment-rules`, `admin-programme-enrolments`; `test_187` |
| 3 | B Learning already started stays open after a transfer | B | DONE (lead merge fixes L-16) | 094993b (2efcbf8, 1f2938d, 40898d9) | `rtt-transfer-continuity` (new), `admin-teacher-postings`, `teacher-postings` |
| 3 | H Free-text designation | H | DONE (lead merge fixes L-16) | 935ba4a (2ca82de, a6877c5) | `admin-ascend-participants`, `admin-ascend-participant-detail`, `programmes-participant`, `staff-pii-projection`, `catalog-check` |
| 3 | G Consent retention: metadata, expiry, dry run, gated deletion (off) | G | DONE (lead merge fixes L-16) | 8abf5c3 (9dde5f0, c60c070) | `consent-retention` (new); `test_189` (new) |
| 3 | E2 Approvals pages for assigned trainers | E | DONE (lead merge fixes L-16) | 543d1dc (ee405ae, 0c02378, 4d9d58e) | `approvals-queue`, `approvals-trainer-review`, `programmes-assignments`; `test_184` |
| 3 | F2 Certification eligibility warning (never blocks) | F | DONE (lead merge fixes L-16) | 80eb1ab (85f1825) | `admin-certifications` |
| 4 | J2 Completion configuration grid | J | DONE (lead follow-ups L-18..L-21) | 13e3c22 (875b241, 051985b) | `admin-completion-rules` (new) |
| 4 | J3 Completion in the app: status, reasons, revoke, recheck, CSV; lost lapses flagged by the sweep (`_post/026`, L-14) | J | DONE (lead follow-ups L-18..L-21) | 6994192 (b0d1a4b, 87c505f) | `programme-auto-completion` (new), `completion-rules-sql`, `programme-completion`, `admin-programme-enrolments`; `test_191` |
| 4 | I Bulk participant onboarding (CSV) | I | DONE (lead follow-ups L-18..L-21) | 9ecc86e (fdb8885, e4f4e17, 51e4a10) | `ascend-onboarding` (new); `test_190` (new), `test_172` |
| 4 | LA (lead follow-up) Completion-rule guards on every write path (L-18) | J | DONE | 61343d5 (ae47102, 8653b20, 34592fb) | `admin-completion-rules` |
| 4 | LB (lead follow-up) Test faults scoped to their own rows; `completion_rule_items_rule_fk` mapped; completion-grid audit rows (L-21) | J | DONE | a3efe42 (cb88439) | `admin-ascend-participants`, `admin-db-errors-programme-rules`, `assignments`, `documents-api` |
| 5 | F1 Session material for RTT trainers; Training links | F, E | DONE (L-23..L-26) | da2fce7 (f5f497c, bd04e16) | `training-material` (new), `training-access`, `training-workspace` |
| 5 | J4 Completion displays; consent wording in English | J, K | DONE (L-23..L-26) | 6be2e8f (a531fb9, 9585d48) | `programmes-participant`, `teacher-participation` |
| 5 | SD Demo seed for the new rules | all | DONE (L-23..L-26) | 0a44953 (5771f12, 44553ec) | No test file changed; `scripts/demo/up.sh --reset --no-app` seeded the section 4.8 data twice cleanly (L-26) |
| 1-5 | P1 to P5: feat merged into `integration/redesign-programmes` after each wave | all | DONE (P1 to P5 merged) | 5718da3 (P1); ab9895f, 6ae7783, 8516a90 (P2); 37643e6, 1794436 (P3); 878fd32, 269d759 (P4); 9c30096 (P5) | The integration variants of `ui-nav-inactive-record` (P1), `training-access`, `training-workspace` and `dashboard-programmes` (P2, P5) |
| 6 | L Home figures (integration only) | L | DONE (integration; review fix 782711a; its tests pass in V, v4-int gate 5) | Committed on `integration/redesign-programmes` after P5: 8672962, 8363daa, 782711a (the panel's default read in one snapshot) | `dashboard-programmes`, `programme-figures-consistency` (new) |
| 7 | E2E Browser journeys for PLAN section 9.3 (integration) | all | DONE. The first full run on 919f081: 94 passed, 1 failed (`05-admin.spec.ts:90`, ERR_ABORTED, environmental, L-33), 24 not run (`D:/GML/.tmp/w7-run1.log`); then 119/119 on 195ccca (`D:/GML/.tmp/e2e-fix-implementer/e2e-fix1.log`) | Committed on integration: 919f081 (every row of 9.3, with L-17, L-22, L-25); the fix 195ccca (`upgrade-insecure-requests` only over https) and its review 174e2ea (`preflight.sh` fails an http `APP_URL` on a public `DOMAIN`), on feat as the cherry-picks b5c1d0f and 216ced0 (L-32) | `tests/e2e` 01 to 06 (119 tests); `csp`, `scorm-content`; `preflight-sh`; `test_180` |
| 8 | DOC-F Feature-branch documents: this ledger, `decisions.md`, the release documents, the demo documents; the final evidence is V's | all | Part 1 DONE. Part 2 (the V record, the UAT, PLAN section 17) written on `task/doc-f2`, for the lead to merge | Part 1: 7b35855 (4c2e35f, 593a953) | The governance and scripts tests that read documents |
| 8 | DOC-I Product documents and the i18n review backlog (integration) | all | Part 1 DONE (integration). Part 2 (the feature list's out-of-date status lines the UAT names, WT-14; the security and UAT fixes; the Word and PDF rebuilt; the backlog's missing keys) written on `task/doc-i2`, for the lead to merge | Part 1: 0648caa on integration (b358ef6, cf99078, 62b8018); part 2: e8a9cd9 and d6af758 on `task/doc-i2` | — |
| 9 | SX-SQL Completion lapses judged over what she was recorded on; PUBLIC EXECUTE revoked from every app function on every deploy (gate-9 findings completion#0, medium, and completion#1, low) | J | DONE (L-27, L-28) | 6a7215b (48db843, 3c8327b, 6e70f81, 1570b1c, 06d52ec) | `completion-rules-sql`, `catalog-check`, `function-privileges-every-deploy` (new); `test_191` |
| 9 | SX-ONB One whitespace fold for names in JavaScript and SQL; a NUL refuses only its own onboarding line (onboarding#0, medium) | I | DONE (L-29) | 35826ac (9dcddc2, f1d5943, baa96be) | `ascend-onboarding`, `admin-csv-import-twice`, `admin-ascend-participants`, `account-request-approve` |
| 9 | SX-ID A kept login no longer streams the videos she uploaded as a teacher (identity#0, medium) | C | DONE (L-30) | d24eac2 (ef8effa, 75717e4) | `role-deactivation-live-grants`; `test_186` |
| 9 | SX-SCOPE A teacher's unsent plan stays hers when she is deleted, her session is moved, or an owner is typed into the grid (rowscope#0, medium; rowscope#1 and #2, low) | M | DONE (L-31) | b5f9524 (f6c6bd5, 778cba3, 6c4ef09) | `admin-draft-plans-grid`, `teaching-draft-privacy`, `seed-after-purge`; `test_187` |
| 9 | Security delta review of 7b35855..216ced0 and of the integration port a4ab8a2 | all | DONE: 2 lows, 0 medium (`_post/028`'s rollback recipe, removed in 198577a; known low b). With the gate-9 review of 6af2239..7b35855 (7 findings, all fixed and verified), it meets gate 9 (L-35) | — | — |
| 9 | Lead fixes after the delta review and V attempt 1 | — | DONE (L-34, L-37) | 198577a (a stable roster order; no rollback recipe in `_post/028`), 81abba0 (`teacher-transfer` makes its own RTT phase) | `teaching-attendance-csv`, `admin-draft-plans-grid`; `teacher-transfer` |
| 9 | P6 parts 2 to 5: feat merged into `integration/redesign-programmes` | all | DONE | a4ab8a2 (feat at 216ced0: the SX fixes), 9788498 (198577a), 70b137b (81abba0), 97bd41c (b515574: the UAT fixes, with the E2E edits they needed in 03-ascend, 04-rtt and 05-admin and the i18n backlog's UAT section); then e77bf2f merges task/uat-ui. Part 1 was a9835a6 (7b35855) | The integration-only tests and `tests/e2e`, in V |
| 9 | V attempt 1 (29 Oct 05:05-06:24): feat 198577a, integration 9788498, default concurrency | all | Not counted (L-42). feat gates 1 to 8 green. Integration gate 5 failed: 1 real test-isolation defect (fixed in 81abba0, L-37) and 6 crashes at the machine's commit limit, environmental (L-36, L-38) | — | `D:/GML/.tmp/lead-scripts/final-v1-result.json`; `gate-logs/v-*` |
| 9 | V attempt 2 (29 Oct): feat 81abba0, integration 70b137b, `--concurrency 4` | all | Not counted (L-39): feat gates 1 to 6 green; integration cut off after behaviour run 1 when the PC was rebooted | — | `gate-logs/v2-feat-summary.txt`, `v2-int-summary.txt` |
| 9 | UAT: every feature and the demo script, on integration 70b137b | all | DONE: 33 features, 7 pass, 26 pass with issues, 0 fail; 1 critical (LC-D2), 0 high, 14 medium, 69 low. E2E 119/119 twice; gates (v3-int and the feat rehearsal) green | — | `D:/GML/.tmp/uat/UAT-REPORT.md`; `D:/GML/.tmp/lead-scripts/uat-result.json` |
| 9 | LC-D2 A refused Server Action gets a page load, not a rewrite (UAT critical) | all | DONE (L-40) | e4b1fc0, and its review test 29fad53 (on feat) | `proxy-role-matrix`, `auth-initial-password` |
| 9 | task/uat-seed M1: the demo data gives Reading comprehension a module, two lessons, a reading and a live quiz | UAT | DONE (L-41) | 2919a09 (07c2529) | No test file changed; a scratch seed proof (`D:/GML/.tmp/uf-seed/`) and the on-screen re-check |
| 9 | task/uat-attendance M2 and WT-05: a refused save keeps what was typed and names the row; a cohort's sheet lists Participants | UAT | DONE (L-41) | 1ed0f69 (f01a3ff) | `cohort-attendance`, `rtt-attendance-marking`, `completion-rules-sql`, `programme-auto-completion` |
| 9 | task/uat-onboarding M3: the onboarding report counts every person it enrolled | UAT | DONE (L-41) | 6734fcd (3e9a898) | `ascend-onboarding` |
| 9 | task/uat-mentoring M4 and MEN-D4: a pairing's last meeting is the latest one held; "1 meeting" | UAT | DONE (L-41) | b515574 (a3af2dd) | `mentorship-meeting-counts` |
| 9 | task/uat-ui WT-09 and WT-04 (integration only): a readable Go home button; the starting password leaves the Create account form | UAT | DONE on integration (L-41, L-43) | e77bf2f (345b090) | e2e `02-permissions`, `05-admin` |
| 9 | V, the counted run (L-42): feat b515574, integration e77bf2f | all | DONE (local gates; no CI or staging): gates 1 to 8 green on both, E2E 119/119 twice, every fixed defect re-checked on screen, the hand check clean | — | `test-evidence.md`, "Final verification (V)"; `D:/GML/.tmp/lead-scripts/uat-fixes-final-result.json` |

Lead merge fixes between waves: 67ea404 (W1: `dashboard.viewed` documents `recordInactive`; repo comments describe draft privacy, L-7), 7dd585d (W2: `ui-rtt-quiz-a11y` uses its own subject, L-13), 91cb552 (W3: `_admin-fixture` drops a teacher's enrolments as it deactivates her; the catalog-check comment on L-9; the profile intro; the audit doc, L-16), 08e53f3 (W3 gate: the snapshot check skips `_post` constraint triggers; `consent-review` looks at its own rows).

Wave 9 ran after the waves above: the gate-9 security fixes (SX-*), P6, V and the UAT. It ended at b515574 on `feat/programme-foundation` and e77bf2f on `integration/redesign-programmes`, the commits the counted V ran on (PLAN section 17, L-42). Nothing is pushed, merged into `main` or deployed.
