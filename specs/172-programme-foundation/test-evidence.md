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

## Full suites after R1 (part 1)

Fresh database `gml_r1`. Pending: see the next entry.
