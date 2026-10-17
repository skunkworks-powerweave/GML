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
| P0-10 Release runbook | NOT STARTED | |
| P0-11 Decision log | IN PROGRESS | `decisions.md`: proposed defaults await the owner |

## R1 (security and role foundation)

| Task | Status | Notes |
|---|---|---|
| F1-01 Allow-lists instead of "not a teacher means staff" | IMPLEMENTED | `STAFF_ROLES` in `roles.ts`; `rttScope`, `repoScope` and upload titles use it. Test: `role-least-privilege` |
| F1-02 Remove `role ?? "teacher"` fallbacks | IN PROGRESS | Layout, Sidebar, BottomTabs and /menu now fall back to nothing / `member` (with F1-06). Dashboard, repo pages and settings still to do, on top of P0-09 |
| F1-03 Allow-lists on legacy surfaces | IMPLEMENTED (partly) | Proxy: legacy prefixes (including `/gate`) limited to `LEGACY_ROLES`; quickfind returns nothing to other roles. The shared observer-eligibility helper is skipped (no behaviour change; revisit in R4) |
| F1-04 `actorStatus` for every role | IMPLEMENTED | `auth.ts`: per-request read for every role, an inactive mentors row locks the login, and `mentorIdFor` filters active. Tests: `role-deactivation`; auth fixtures given profiles |
| F1-05 `recordAuditTx` | IMPLEMENTED | `lib/audit.ts`. Test: `audit-in-transaction` |
| F1-06 `member` enum value and nav entries | IMPLEMENTED | 0044 (ADD VALUE alone); `member` in shared `ROLES`; nav and tabs: Home, Inbox, Settings; labels in en/hi/bo; empty FTUX tour. The redesign (P0-09) must carry these entries when it lands |
| F1-07 Executed proxy and API role matrix (Sonnet) | IMPLEMENTED (proxy half) | `proxy-role-matrix` runs the real proxy: policy table pinned, 5 roles + unknown role + signed out per prefix (22/22). `test_183` requires every route handler to authenticate or be explicitly public (3/3; five public routes, each with a reason). Executed API 401/403 matrix still open. `api/ping` is public: confirm or delete |
| F1-08 Registry `auditInTransaction` flag | IMPLEMENTED | Grid create/update/delete and per-row CSV audit inside the transaction for flagged entities. Test: `admin-audit-in-transaction` |
| DF-01 Draft privacy | BLOCKED (owner, BQ-31) | Fix the copy or the queries once decided |
| DF-02 Upload tray final status (Sonnet) | IMPLEMENTED | `api/videos/[id]/status` + `WatchTranscode` in `UploadProgress.tsx`. Test: `upload-tray-status` |
| DF-03 Session delete with videos refused (Sonnet) | IMPLEMENTED | Async `guardMutation` (with db) at all call sites; `guard.sessionHasVideos` in en/hi/bo. Test: `admin-session-video-guard` |
| DF-04 Account approval links the roster row and keeps the phone (Sonnet) | IMPLEMENTED | `account-requests.ts`. Test: `account-request-approve` |

## R2 (programme spine)

| Task | Status | Notes |
|---|---|---|
| F2-01 Migration 0045: programmes, cohorts, programme-scoped phases, enrolments | IMPLEMENTED | Commit 2da4900. Upgrade check PASS |
| F2-02 RTT surfaces RTT-only (Sonnet) | IMPLEMENTED | Commit 6a123f2. Test: `programme-rtt-only` |
| F2-03 Registry entities for the spine (Sonnet) | IMPLEMENTED | Commit 6a123f2. Test: `admin-programme-enrolments` |
| F2-04 `member` assignable; member dashboard empty state | IN PROGRESS | `member` is a real role (F1-06). Admin account form and dashboard empty state still to check |
| F2-05 RTT enrolment backfill + enrol-on-insert | BLOCKED (BQ-02/03) | Needed by R6 |
| F2-06 Ledger check enforcing | NOT STARTED | |
| F2-07 Bulk login creation + credential runbook | NOT STARTED | BQ-39 |

## R3 (posting history)

| Task | Status | Notes |
|---|---|---|
| RT-01..03, RT-07 Schema, triggers, backfill, transfer library, class links follow the school | IMPLEMENTED | Commit 258ce45. Tests: `teacher-postings`, `teacher-transfer`. Upgrade check PASS |
| RT-04..06 Postings page, registry entity, profile card (Sonnet) | IN PROGRESS | |
| RT-08 Content continuity after transfer | BLOCKED (BQ-09) | |

## R4 (training delivery, BD-4)

| Task | Status | Notes |
|---|---|---|
| RT-10, RT-12 Migration 0047 | IMPLEMENTED | Commit ee9ef8f. Upgrade check PASS (N-1 subset green) |
| RT-11 RTT readers RTT-only | IMPLEMENTED | Calendar filters programme and cancelled; attendance and progress readers were already RTT-only through inner joins on the subject |
| RT-13 `_post/019` rules | IMPLEMENTED | Commit ee9ef8f. Test: `training-delivery-rules` (6), including revoke-vs-staff races in both orders |
| RT-14 Capability map, per-request context, `requireCapability` | IMPLEMENTED | `lib/training/access.ts`, `lib/guards.tsx`. Tests: `training-access`, `test_184` |
| RT-15 Certifications entity + revoke action | NOT STARTED | BQ-18 for who awards and expiry; the database rules hold either way |
| RT-16 Staffing entities | NOT STARTED | |
| RT-17 Trainer attendance | IMPLEMENTED | A staffed trainer marks her own session; cancelled sessions take no marks. Assistants do not mark and there is no edit window until BQ-16 is answered. Enrolment roster for non-RTT sessions comes with AS-07. Test: `rtt-attendance-marking` |
| RT-18 `/training` workspace | IMPLEMENTED | Test: `training-workspace` |
| RT-19 Merged nav | IMPLEMENTED | `navFor` / `tabsFor`: Training only with a live programme role; otherwise identical. Test: `training-workspace` |
| RT-20 Training observation form | IMPLEMENTED | Staffed observer only; submitted is final (database); audited in the transaction. Who else reads them waits on BQ-19. Test: `training-workspace` |
| RT-21 Trainer access to RTT content | BLOCKED (BQ-40) | |

## R5 to R7

All tasks are NOT STARTED unless listed here. The order and IDs are in `plan.md` §G.2:
- R5: AS-01..09.
- R6: AS-10..12.
- R7: AR-01..06.
- QA: QR-01..07.
