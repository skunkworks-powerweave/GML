# Test evidence 172

All runs are local: a Windows host, against the `gml-qa-pg` container (Postgres 16.4, matching CI) or the local Supabase copy (PG 17.6, read-only). CI has not run yet, because the branch is not pushed.

## Pending final verification (V)

The approved rules (AP-A to AP-M) were built in waves 1 to 5 on `feat/programme-foundation` (to 6ae7e9e); each wave gate was run by the lead (`tasks.md`, "Approved rules sprint"). The final evidence is not here yet. V (`approved-rules/PLAN.md` section 9) runs on frozen, clean checkouts of the final feat and integration commits, against fresh local databases, reruns nothing to get a pass, and will record here:

- the two commits, the date and the workflow;
- each gate of PLAN section 9.1, for feat and for integration: migrate on an empty database and a second run that applies nothing; the catalog check (manifest, RLS, grants, no PUBLIC EXECUTE on the new functions, every invariant 0, the four new ones included); typecheck, lint and build; governance (186 to 191, and on integration `test_redesign_l10n_register`) and scripts; the behaviour suite, three consecutive runs; the upgrade check from `origin/main`; the backfill rehearsal (`rtt_enrolment_backfill()` twice on the upgraded baseline, and `rttBackfillPreview`); the static checks; the security review of `6af2239..final`; browser E2E twice from fresh resets (integration); the hand check of the new screens;
- every skip, with its reason, and every failure with what it was.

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

## Full suites at 96db712 (frozen worktree, fresh database)

| Suite | Result |
|---|---|
| migrate, typecheck, lint, build | all pass |
| governance | 1,666 tests: 1,664 pass, 0 fail, 2 skip |
| scripts | 141 tests: 138 pass, 3 fail. The three are `deploy-flow` cases that failed to start a process (Windows exit 3221225794, `STATUS_DLL_INIT_FAILED`) while a dev server and other jobs were running; all 141 pass at 8436ceb on a quiet machine |
| behaviour | 1,545 tests: 1,516 pass, 0 fail, 29 skip |

## Independent review (17 Oct, read-only, workflow `wf_9122660d-802`)

Four reviewers (security, database, RTT regression, flows), each finding re-checked by a separate verifier, and a reconciliation of all 93 requirement rows. Critical and high findings, all fixed and re-tested:

| Finding | Severity | Fix | Test |
|---|---|---|---|
| FLOW-1 / DB-3 / FLOW-2: no screen could enrol an ASCEND participant; the enrolment picker hid participants | critical / high | 39a70df | `admin-programme-enrolments` (9/9); browser |
| SEC-1: account approval linked a teacher's roster row on phone and school alone | high | b2dccf3 (name must match too) | `account-request-approve` (10/10) |
| FLOW-4: a trainer could mark her own attendance | high | dca5dac (her own row is off her roster) | `rtt-attendance-marking`, `cohort-attendance` |
| FLOW-3: admins had no way to a cohort session's attendance | high | dca5dac (Take attendance link per session) | `cohort-attendance` |
| SEC-2: a member could open the RTT hub (captions, resource links) and stream resource PDFs | medium (was high) | 8f944f9 (legacy roles only) | `proxy-role-matrix`, `admin-platform-pdf-upload` |
| RTT-2: a cancelled session still showed on the teacher's subject page with a Join link | medium (RTT regression) | b78b04d | `rtt-session-links` |

The medium and low findings left open are listed in `readiness-report.md` and `release-readiness.md`.

## Browser and phone walkthrough (17 Oct, local isolated stack)

On `integration/redesign-programmes`, with `next dev` against a local database and the behaviour suite's fake Auth and Storage (no cloud service reached), test logins created for the run. Desktop 1366x900 and phone 375x812.

- ASCEND end to end: cohort and participant created; participant enrolled from the grid (after the 39a70df fix; before it, impossible); trainer staffed; webinar scheduled; assignment set.
- Participant on a phone: My programmes (sessions, phases, consent), consent PDF uploaded (201, "Received"), assignment attempt 1 with answer, link and image, sent.
- Trainer on a phone: /training lists only her session; attendance marked; refused /admin, /repo/teachers, another person's attempt and the consent file. Found: a member could open /rtt (fixed in 8f944f9).
- Programme admin: consent verified (no erase button for her); changes requested with a comment. Participant: attempt 2 sent. Super admin: approved; completion recorded with indicators shown; cohort CSV has a byte order mark; each step has its audit row.
- RTT regression: teacher dashboard (redesign), /rtt (her phase and subjects), /teaching, empty /training, 404 on /programmes, /admin refused; mentor and observer dashboards, section gates as before, admin pages refused.
- Re-check after round 2 (integration branch at c163963): admin index groups every table (no "Other"), the sidebar reads "Observation & mentoring", the participant detail page, the programme reports page (also at phone width: no page-level horizontal scroll) and the cohort's allocation section render the walkthrough's data correctly.
- Found and fixed on the integration branch (f6cd32c): the redesign's admin index put every spec 172 table under "Other"; the super admin's "Programmes" item opened Observation (now "Observation & mentoring", BQ-48 default).

## Remaining engineering (17 Oct, implemented by Sonnet agents, each reviewed by an Opus reviewer, follow-ups applied)

| Item | Commits | Tests |
|---|---|---|
| F1-02 teacher-role fallbacks | 1d20cdb | `test_185` |
| F1-07 executed API role matrix; WhatsApp member sender | 5826d41, 467834b | `api-role-matrix` (81: 80 pass, 1 skipped with reason), `whatsapp-sender` (5/5) |
| QR-02 smoke checks | 51cf74e, 8436ceb | `node --check`; not run against a deployment |
| AS-06 participant detail page and login link | 3416682, 467834b | `admin-ascend-participant-detail` (5/5) |
| TA-01 calendar names staffed trainers; DM-06 actor on trigger postings | 0a1a771, 506d351 | `rtt-calendar-trainers`, `admin-teacher-postings` |
| SC-02 staff PII projection | de226a3, 8436ceb | `staff-pii-projection` (3/3) |
| TA-09 allocation report | 5902a2e, 8436ceb | `programme-allocation-report` (3/3) |
| AR-02 programme reports | 0b5ae9f, 8436ceb, 2fa4df0 | `programme-reports` (5/5; 25/25 three times when run in parallel with the files that add programmes and phases) |

## Full suites at 8436ceb (frozen worktree, fresh database `gml_full`)

| Check | Result |
|---|---|
| migrate on an empty database; second run | pass; the second run applies nothing |
| catalog check | manifest match; every invariant 0 |
| typecheck, lint, build | all pass |
| governance | 1,668 tests: 1,666 pass, 0 fail, 2 skip |
| scripts | 141 tests: 141 pass, 0 fail |
| behaviour | 1,648 tests: 1,614 pass, 4 fail, 30 skip. The four (`breadcrumbs` F131, `ui-chrome-i18n` F134, two `programme-reports` cases) are fixed in 2fa4df0 |
| upgrade check from `origin/main` (fcf6535) | PASS |

## Final full suites (18 Oct)

**Feature branch at 17a2986** (detached worktree, fresh databases):

| Check | Result |
|---|---|
| migrate on an empty database; second run | pass; the second run applies nothing |
| catalog check | manifest match; every invariant 0 |
| typecheck, lint, build | all pass |
| governance | 1,668 tests: 1,666 pass, 0 fail, 2 skip (FR-007 harness logs, skipped when `workspace/` is absent) |
| behaviour | 1,649 tests: 1,619 pass, 0 fail, 30 skip |
| scripts | 141 tests: 141 pass, 0 fail |
| upgrade check from `origin/main` (fcf6535) | PASS |

**Integration branch `integration/redesign-programmes`** (redesign + spec 172, local):

| Check | Result |
|---|---|
| at 4625abb: migrate, typecheck, lint, build | all pass |
| at 4625abb: governance | 1 real failure: the redesign's l10n review register still had the old `nav.programmes` wording; plus FR-007, which runs only because the worktree holds the local browser-test files under `workspace/` |
| fix 09aa5d2 | register updated; `crumb.programmes` (the word for the `/admin/programmes` and `/programmes` pages) restored to "Programmes", which f6cd32c had renamed by mistake, with a test |
| at 09aa5d2: governance (with `workspace/` set aside, as in a fresh checkout) | 1,672 tests: 1,670 pass, 0 fail, 2 skip |
| at 09aa5d2: behaviour, fresh database | 1,676 tests: 1,646 pass, 0 fail, 30 skip |

Not run anywhere: CI (nothing is pushed), staging, a real Supabase project (`_post/020` storage policies are skipped on plain Postgres), a real phone, the smoke test against a deployment.

## Final verification for the demo (20 Oct)

The two final commits were checked out frozen (detached, clean, no `workspace/`) and run on fresh databases in the local test Postgres. Workflow `wf_94b6ebe4-697`; logs kept in the session scratchpad.

| Check | feat 8ea917a | integration dfe3fbf |
|---|---|---|
| migrate on an empty database; second run | pass; the second run applies nothing | pass; the second run applies nothing |
| catalog check | manifest match; every invariant 0 | manifest match; every invariant 0 |
| typecheck, lint | pass, 0 warnings | pass, 0 warnings |
| build (placeholder `DATABASE_URL`, as CI) | pass | pass |
| governance | 1,668 tests: 1,666 pass, 0 fail, 2 skip | 1,672 tests: 1,670 pass, 0 fail, 2 skip |
| scripts | 141 / 141 | 141 / 141 |
| behaviour, every file | 293 files: 1,671 pass, 0 fail, 30 skip | 297 files: 1,710 pass, 0 fail, 30 skip |
| upgrade check from `origin/main` (fcf6535) | PASS; 60 tables, 0 unexpected changes; baseline tests 47 / 47 | PASS; same |

Skips: FR-007 (2, no `workspace/`), transcode (25, no ffmpeg here), worker shutdown (4, no SIGTERM on Windows), the readiness route row (1, needs Storage).

**Browser E2E on dfe3fbf** (`tests/e2e`, Playwright 1.62.1, Chromium 151, the local `gml-demo` stack: GoTrue v2.196.0, Storage v1.72.1, Postgres 17.6.1.167; production build; one worker, no retries), from a fresh `up.sh --reset --no-app` each time:

| Run | phone 01 / 02 | desktop 01 / 02 / 03 / 04 / 05 | phone-pages 06 | Total | Time |
|---|---|---|---|---|---|
| 1 | 13 / 13 | 13 / 13 / 12 / 10 / 7 | 13 | 94 / 94 | 5.4 min |
| 2 | 13 / 13 | 13 / 13 / 12 / 10 / 7 | 13 | 94 / 94 | 4.9 min |

No failures, skips or flaky tests. An earlier run on 185389f (76 pass, 1 fail, 16 not run, identical twice) failed on a stale assertion in 03: the test expected the generic refusal, but the minutes-on-absent sentence (ce7163f) is its own. Fixed in 8d4c4ff; a diagnostic copy with only that line changed passed 93 / 93 there.

The commit that adds the final demo readiness report changes Markdown only; governance was rerun on it.
