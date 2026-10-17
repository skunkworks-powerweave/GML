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
| F1-02 Remove `role ?? "teacher"` fallbacks | NOT STARTED | Touches nav and layout, which the redesign rewrites. Do it on top of P0-09 |
| F1-03 Allow-lists on legacy surfaces | IMPLEMENTED (partly) | Proxy: legacy prefixes (including `/gate`) limited to `LEGACY_ROLES`; quickfind returns nothing to other roles. The shared observer-eligibility helper is skipped (no behaviour change; revisit in R4) |
| F1-04 `actorStatus` for every role | IMPLEMENTED | `auth.ts`: per-request read for every role, an inactive mentors row locks the login, and `mentorIdFor` filters active. Tests: `role-deactivation`; auth fixtures given profiles |
| F1-05 `recordAuditTx` | IMPLEMENTED | `lib/audit.ts`. Test: `audit-in-transaction` |
| F1-06 `member` enum value and nav entries | NOT STARTED | Needs F1-02 and P0-09 (`Record<RoleName>` in `nav.ts`) |
| F1-07 Executed proxy and API role matrix (Sonnet) | IMPLEMENTED (proxy half) | `proxy-role-matrix` runs the real proxy: policy table pinned, 5 roles + unknown role + signed out per prefix (22/22). `test_183` requires every route handler to authenticate or be explicitly public (3/3; five public routes, each with a reason). Executed API 401/403 matrix still open. `api/ping` is public: confirm or delete |
| F1-08 Registry `auditInTransaction` flag | NOT STARTED | |
| DF-01 Draft privacy | BLOCKED (owner, BQ-31) | Fix the copy or the queries once decided |
| DF-02 Upload tray final status (Sonnet) | IMPLEMENTED | `api/videos/[id]/status` + `WatchTranscode` in `UploadProgress.tsx`. Test: `upload-tray-status` |
| DF-03 Session delete with videos refused (Sonnet) | IMPLEMENTED | Async `guardMutation` (with db) at all call sites; `guard.sessionHasVideos` in en/hi/bo. Test: `admin-session-video-guard` |
| DF-04 Account approval links the roster row and keeps the phone (Sonnet) | IMPLEMENTED | `account-requests.ts`. Test: `account-request-approve` |

## R2 to R7

All tasks are NOT STARTED unless listed here. The order and IDs are in `plan.md` §G.2:
- R1: F1-01..08, DF-01..04.
- R2: F2-01..07.
- R3: RT-01..07.
- R4: RT-10..20.
- R5: AS-01..09.
- R6: AS-10..12.
- R7: AR-01..06.
- QA: QR-01..07.
