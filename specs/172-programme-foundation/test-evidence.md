# Test evidence 172

All runs are local: a Windows host, against the `gml-qa-pg` container (Postgres 16.4, matching CI) or the local Supabase copy (PG 17.6, read-only). CI has not run yet, because the branch is not pushed.

## Baseline (branch before spec-172 code, 17 Oct)

| Suite | Result | Notes |
|---|---|---|
| governance | 1,655 tests: 1,653 pass, 0 fail, 2 skip | |
| scripts | 141 tests: 141 pass, 0 fail | |
| behaviour | 1,390 tests: 1,354 pass, 7 fail, 29 skip | **Contaminated**: source files were edited while it ran. Of the 7 failures, `scorm-upload` and `teaching-attendance-csv` passed on re-run. Four were the fixture assumption fixed below. One was a Bhoti string from DF-03, fixed |

## Per task (targeted runs)

| Task | Command / test | Result |
|---|---|---|
| P0-08 | `test_182_migration_discipline` | 6/6 |
| P0-08 | `migrate.ts` ledger report: second run on a scratch DB, then a planted foreign row | Reports "44/45", warns on the planted row |
| P0-06 | `catalog-check.ts` on a fresh DB | manifest: match, exit 0 |
| P0-06 | `catalog-check.ts` on the local Supabase copy (PG 17.6, read-only) | manifest: match, exit 0. Buckets, volumes and shapes reported as counts and labels only |
| P0-06 | `tests/behaviour/catalog-check.test.ts` | 2/2 |
| P0-07 | `scripts/upgrade-check.sh origin/main` on an empty scratch DB | PASS: 60 tables unchanged, second migrate a no-op, manifest match, 6 baseline behaviour files green on the upgraded DB |
| P0-07 | fingerprint negative test (one changed row) | exit 1; exit 0 when declared in `UPGRADE_ALLOW_CHANGED` |
| F1-01 | `role-least-privilege.test.ts` | 3/3 |
| F1-04 | `role-deactivation.test.ts` + `admin-platform-inactive-teacher` + `auth-session-revocation` | 14/14 |
| F1-04 | `auth-password-reset`, `auth-sign-in` (fixtures now give users an LMS profile, as production's hook requires) | 6/6, 12/12 |
| F1-05 | `audit-in-transaction.test.ts` | 2/2 (a failed audit rolls back the business row) |
| F1-03 | governance suite after the proxy and quickfind change | `test_141` slice marker updated (the constant it located was removed); 12/12 |
| DF-02 (Sonnet) | `upload-tray-status.test.ts` + 4 related + 6 governance files | 6/6, 23/23, 88/88 |
| DF-03 (Sonnet) | `admin-session-video-guard` + `admin-cycle-lock` + admin CSV/entity/i18n files | 7/7, 78/78. `i18n-bundles` caught a Bhoti plural argument; fixed, 40/40 |
| DF-04 (Sonnet) | `account-request-approve.test.ts` | 10/10 |
| Typecheck | `pnpm --filter @gml/web exec tsc --noEmit -p .` | exit 0 |

## R2-R7 (17 Oct, targeted runs on scratch databases)

| Area | Tests | Result |
|---|---|---|
| R3 postings: schema rules, transfer, screens | `teacher-postings`, `teacher-transfer`, `admin-teacher-postings` | 6/6, 5/5, 10/10 |
| R4 rules (raw SQL, incl. revoke-vs-staff races both orders) | `training-delivery-rules` | 6/6 |
| R4 access, attendance, workspace, observations | `training-access`, `rtt-attendance-marking`, `training-workspace`, `cohort-attendance`, `programme-role-revoke` | 2/2, 10/10, 3/3, 1/1, 1/1 |
| R4 admin entities (Sonnet) | `admin-certifications`, `admin-programme-staff`, `admin-session-staff`, `admin-rtt-sessions`, `admin-db-errors-training` | 24/24 |
| R5 schema and documents | `ascend-schema`, `documents-api` (fake storage), `consent-review` | 4/4, 4/4, 1/1 |
| R5 entities and participant pages (Sonnet) | `admin-ascend-participants`, `programmes-participant`, `programmes-progress` | 8/8, 6/6, 6/6 |
| R6 assignments | `assignments` (rules + library + queue), `programmes-assignments` (Sonnet), `admin-assignments` | 3/3, 7/7, 1/1 |
| R7 | `programme-completion` (incl. report CSV), `teacher-participation`, `meeting-notifications` (soft cancel) | 2/2, 1/1, 10/10 |
| Roles and nav | `member-role`, `proxy-role-matrix` (6 roles + unknown sentinel + signed out), `test_184` | 2/2, 24/24, 2/2 |
| Migrations | `migrate-ledger` (foreign row aborts before DDL), `catalog-check` (incl. a broken invariant fails it), `drizzle-snapshot` | 1/1, 3/3, 2/2 |
| Upgrade check from `origin/main` | `scripts/upgrade-check.sh` after each of 0047, 0048, 0049+0050 | PASS each time; the row-level fingerprint reported the 3 ASCEND phases as added and no existing row changed; N-1 baseline subset 47/47 |
| Typecheck | `pnpm --filter @gml/web exec tsc --noEmit -p .` | exit 0 |

## Full suites at b2457e7 (frozen worktree, fresh database `gml_full`)

| Suite | Result |
|---|---|
| governance | 1,666 tests: 1,664 pass, 0 fail, 2 skip |
| scripts | 141 pass, 0 fail |
| behaviour | 1,542 tests: 1,513 pass, 0 fail, 29 skip |

Earlier full behaviour run at a93b143: 1,478 tests, 1,449 pass, 0 fail, 29 skip.

Commits after b2457e7 (deaca1b assignments table, 72dd553 login picker, 1e86723 catalog invariants, a7fb71a role revoke) were verified by targeted runs only: `admin-*` and `i18n-*` 307/307, `catalog-check` 3/3, `programme-role-revoke` + `admin-programme-staff` + `breadcrumbs` + `audit-doc-metadata` 15/15. CI has not run: the branch is not pushed.
