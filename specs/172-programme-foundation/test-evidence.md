# Test evidence 172

All runs are local: a Windows host, against the `gml-qa-pg` container (Postgres 16.4, matching CI) or the local Supabase copy (PG 17.6, read-only). CI has not run yet, because the branch is not pushed.

## Final verification (V)

V (`approved-rules/PLAN.md` section 9) ran on 29 October 2026 on clean checkouts (worktrees `D:/GML/wt-docs` for feat and `D:/GML/gml-integration` for integration, `git status` empty before and after), each gate against fresh databases in the `gml-qa-pg` container, through the lead's `gate.sh` under the machine-wide lock. It took three attempts. The one PLAN 9.4 counts is the third, after the acceptance test (UAT) and its fixes: **feat b515574 and integration e77bf2f** (PLAN section 17, L-42). Attempts 1 and 2 and the UAT's own gate are recorded below as they happened. Nothing was rerun to get a pass; a failure the machine caused is recorded as environmental, with its evidence (L-36). Log paths are on the lead's machine; `gate-logs/` is `D:/GML/.tmp/lead-scripts/gate-logs/`.

### Before V: the security fixes and their gates (28 and 29 Oct)

- **Gate-9 security review of 6af2239..7b35855:** 7 findings. Medium: completion#0, onboarding#0, identity#0, rowscope#0. Low: completion#1, rowscope#1, rowscope#2. Four tasks fixed them, each reviewed and checked again by closure verifiers, merged into feat as 6a7215b (SX-SQL), 35826ac (SX-ONB), d24eac2 (SX-ID) and b5f9524 (SX-SCOPE) (PLAN L-27 to L-31; `tasks.md`). With the W7 E2E fix cherry-picked (b5c1d0f, 216ced0), feat was at 216ced0; P6 part 2 merged it into integration as a4ab8a2. Record: `D:/GML/.tmp/lead-scripts/finish-code-result.json`.
- **sx-feat gate on 216ced0** (03:24 to 03:49 IST; `gate-logs/sx-feat-*.log`): green except one environmental failure in its single parallel behaviour run: `ui-error-boundaries.test.ts` died about 610 ms in with exit code 0xC0000005 (a native access violation), before any of its 3 subtests started (`sx-feat-par1.log` line 13565). Run alone it passed 5 times out of 5, and a separate full run on the same head passed: 1,907 tests, 1,877 pass, 0 fail (`D:/GML/.tmp/sx-merge-feat/par2.log`).
- **sx-int gate on a4ab8a2** (04:03 to 04:28 IST; `gate-logs/sx-int-*.log`): green except `teaching-attendance-csv` (not ok 1442), a pre-existing order tie in `roster()` that the w1 gate had also hit; 198577a fixed it (L-34).
- **Security delta review** of 7b35855..216ced0 and of the port a4ab8a2: 2 lows, 0 medium. `_post/028`'s rollback recipe was removed in 198577a; the name-folding residual is known low b (PLAN section 17.2). With the gate-9 review this meets gate 9 (L-35).

### Attempt 1 (29 Oct, 05:05 to 06:24 IST): feat 198577a, integration 9788498; not counted

Node's default behaviour-test concurrency. Record: `D:/GML/.tmp/lead-scripts/final-v1-result.json`; logs `gate-logs/v-feat-*.log`, `v-int-*.log`.

| Gate | feat 198577a | integration 9788498 |
|---|---|---|
| 1 Migrate twice | pass; the second run a no-op | pass; the second run a no-op |
| 2 Catalog | manifest match; every invariant 0 | manifest match; every invariant 0 |
| 3 Typecheck, lint, build | pass, 0 warnings | pass, 0 warnings |
| 4 Governance; scripts | 1,708 tests: 1,706 pass, 0 fail, 2 skip; 145 / 145 | 1,712 tests: 1,710 pass, 0 fail, 2 skip; 145 / 145 |
| 5 Behaviour, three runs | 3 x (1,907 tests: 1,877 pass, 0 fail, 30 skip) | **FAIL.** Run 1: 1,940 tests, 1,908 pass, 2 fail. Run 2: 1,938, 1,904, 4 fail. Run 3: 1,947, 1,916, 1 fail (30 skip each; runs 1 and 2 count fewer tests because crashed files never reported the rest) |
| 6 Upgrade check | PASS, 47 / 47 | PASS, 47 / 47 |
| 7 Backfill rehearsal | preview 10 / 10 / 0 / 0; two runs 0 / 0 / 0 / 0 | n/a |
| 8 Static checks | pass | pass |

The seven integration failures, each with its classification:

| Run | Test | Classification | Evidence |
|---|---|---|---|
| 1 | `seed-after-purge`: purge --apply keeps real programme data… (not ok 1337) | environmental | `spawn UNKNOWN`: Windows could not create the child process; no assertion failed. Alone afterwards 11 / 11 (`D:/GML/.tmp/v-v-int/alone-seed-after-purge.log`) |
| 1 | `teach-back-approval.test.ts`, the whole file (not ok 235) | environmental | V8 "Fatal process out of memory: Zone" (exit code 0x80000003) after subtests 1396 to 1399 passed. Alone 12 / 12 |
| 2 | `programme-auto-completion.test.ts`, the whole file (not ok 171) | environmental | exit code 0xC0000005 after 3 of 7 subtests, no assertion failed. Alone 7 / 7 |
| 2 | `student-progress.test.ts`, the whole file (not ok 234) | environmental | V8 fatal out of memory after ok 1385. Alone 24 / 24 |
| 2 | `transcode-lifecycle` F04 (not ok 1504) | environmental | the spawned worker died "Fatal JavaScript out of memory" while starting, so it never reaped the job. Alone 12 / 12 |
| 2 | `transcode-tools` W3-55 (not ok 1537) | environmental, on the weakest evidence of the six (no crash trace) | the worker never claimed the job in 60 s, in a run that lost three other processes to memory. Alone 7 / 7 |
| 3 | `teach-back-approval`: only the video's own teacher sends it… (not ok 1397) | **real: a test-isolation defect**, not a product defect | `terms_phase_id_phases_id_fk` (23503) in `_rtt-world`'s cleanup: `teacher-transfer` had put its term on that world's phase. Fixed in 81abba0 (L-37) |

During the runs commit memory stood at 46,231 of 46,968 MB, with 16,448 MB of paged pool (measured in run 3). The single-file runs are evidence only, not results. From then on V ran the behaviour suite at `--test-concurrency=4` (L-38).

### Attempt 2 (29 Oct, from 06:39 IST): feat 81abba0, integration 70b137b, `--concurrency 4`; not counted

feat 81abba0 (06:39 to 07:38 IST, `gate-logs/v2-feat-summary.txt`): gates 1 to 6 green; governance 1,708 tests, 1,706 pass, 2 skip; scripts 145 / 145; behaviour 3 x (1,907 tests: 1,877 pass, 0 fail, 30 skip); upgrade PASS. Integration 70b137b (from 07:38 IST, `gate-logs/v2-int-summary.txt`): gates 1 to 4 green, then behaviour run 1 (1,947 tests: 1,917 pass, 0 fail, 30 skip), and then the PC was rebooted. Recorded as it happened and not counted (L-39).

### The acceptance test (29 Oct, after the reboot): integration 70b137b

Every feature and the demo script were tried in a browser the way real people would use them, through the testers' scripted steps (their Playwright specs, archived in `D:/GML/.tmp/uat/specs-archive/uat/`), on the local demo (http://localhost:3101 on this machine, a production build, synthetic data, 14 logins), each problem checked by a second tester. Report: `D:/GML/.tmp/uat/UAT-REPORT.md`; run record: `D:/GML/.tmp/lead-scripts/uat-result.json`.

- **33 features:** 7 pass, 26 pass with issues, 0 fail. All 12 demo sections ran: 9 passed in full, 3 in part.
- **Defects:** 144 problem reports, merged to 1 critical, 0 high, 14 medium, 69 low, 18 cosmetic (not sent to a verifier) and 14 refuted.
- **E2E on 70b137b:** 119 / 119 twice, each from a fresh reset (5.9 and 9.4 min; `D:/GML/.tmp/uat/work/e2e-1/e2e-run1.log`, `e2e-2/e2e-run2.log`).
- **Gates:** v3-int on 70b137b (13:20 to 14:18 IST, `gate-logs/v3-int-summary.txt`) green: governance 1,712 tests, 1,710 pass, 2 skip; scripts 145 / 145; behaviour 3 x (1,947 tests: 1,917 pass, 0 fail, 30 skip); upgrade PASS. feat 81abba0 from the v2-feat logs, with gates 7 and 8 run again: green, the rehearsal 10 / 10 / 0 / 0 then 0 / 0 / 0 / 0 twice.
- **The critical defect, LC-D2:** a form sent from a page its sender could no longer use (a teacher made inactive while her quiz was open) was rewritten by `proxy.ts` to `/forbidden`; Next 16 handed it back to the page, and the server sent the request to itself for about five minutes (open connections rose from 5,081 to 10,053; 4,149 errors in the app log). Fixed in e4b1fc0: a refused Server Action gets an empty response with `x-action-redirect`, so the browser does a full page load (`proxy-role-matrix` posts an action for every prefix and role, red before the fix); 29fad53 adds the must-change test the UAT-fix review asked for (`auth-initial-password`) (L-40).
- **Mediums fixed before the demo** (L-41): M1, the demo data had no RTT learning material (task/uat-seed, 07c2529, merged 2919a09); M2, a refused attendance save wiped every typed mark (task/uat-attendance, f01a3ff, merged 1ed0f69, with WT-05's "Teachers (3)" heading on a cohort sheet); M3, the onboarding report said "0 enrolled" (task/uat-onboarding, 3e9a898, merged 6734fcd); M4, the mentor card called a future meeting the last one (task/uat-mentoring, a3af2dd, merged b515574, with MEN-D4's "1 meetings"). Two lows the demo shows were fixed on integration: WT-09, the unreadable Go home button, and WT-04, the starting password left in the Create account form (task/uat-ui, 345b090, merged e77bf2f). P6 part 5 (97bd41c) brought the feat fixes to integration with the E2E edits they needed.
- **Mediums that wait** until after the demo, in the order of UAT-REPORT section 7 "Can wait", each open: M6 (two admins on one row), M7 (an admin verifies a consent correction she uploaded; also an open owner question), M8 (no on-screen consent correction), M9 (a live quiz with no questions); M10 (the RTT group page's figures), M11 (a locked login listed as active), M12 (the marks count), M14 (the phases table); M5 (Take attendance and Revoke on a phone); M13 (the audit log's cells and UTC times). Then the phone layouts, the audit and time lows (SA-D7, CNT-D5), the other lows, the cosmetic items and housekeeping.

The fixes were reviewed together (`uat-fixes-final-result.json`, review): 3 medium findings, the E2E edits the fixers could not make on feat, applied in 97bd41c; 1 low, the must-change test, fixed in 29fad53; 1 nit, the i18n backlog, applied in 97bd41c. The review found no open redirect in `x-action-redirect` and no change for a non-action POST.

### The counted V (L-42): feat b515574, integration e77bf2f

gate.sh with `--concurrency 4`. v4-feat ran 17:00 to 17:57 IST and v4-int 17:57 to 18:57 IST, each with a clean worktree before and after, and dropped its databases afterwards. Logs: `gate-logs/v4-feat-*.log` and `v4-int-*.log` (summaries `v4-feat-summary.txt`, `v4-int-summary.txt`); the record is `D:/GML/.tmp/lead-scripts/uat-fixes-final-result.json` (gates, browser).

| # | Gate (PLAN 9.1) | feat **b515574** | integration **e77bf2f** |
|---|---|---|---|
| 1 | Migrate an empty database, then again | pass; the second run applied nothing (every `_post` file "already applied", only the two `_post/always` files ran) | pass; the same (52 / 52 numbered, `_post` 001 to 028) |
| 2 | Catalog check | manifest match; 52 numbered and 28 `_post` migrations; `tablesWithRlsOff` [], `publicPolicies` 0, `apiTableGrants` 0, `functionsExecutableByPublic` []; all 9 invariants 0: `teachersWithoutOneOpenPostingAtTheirSchool`, `programmesMissing`, `enrolmentsWithoutOneParticipant`, `futureDutiesUnderRevokedRoles`, `activeTeachersWithoutRttEnrolment`, `inactiveTeachersWithOpenRttEnrolment`, `designationsNotCarriedOver`, `appFunctionsExecutableByPublic`, `completionsLiveTwice` | the same |
| 3 | Typecheck (4 packages), lint, build | pass; lint 0 warnings; production build with the placeholder `DATABASE_URL` | pass; the same, and the build lists `Proxy (Middleware)` |
| 4 | Governance; scripts | 1,708 tests: 1,706 pass, 0 fail, 2 skip; `test_186` to `test_191` all ok (ok 1584 to 1621); scripts 145 / 145 | 1,712 tests: 1,710 pass, 0 fail, 2 skip; 186 to 191 all ok; `test_redesign_l10n_register` 4 / 4 (ok 1691 to 1694); scripts 145 / 145 |
| 5 | Behaviour, three consecutive runs, each on a fresh database | 3 x (1,912 tests: 1,882 pass, 0 fail, 0 cancelled, 30 skip) | 3 x (1,952 tests: 1,922 pass, 0 fail, 0 cancelled, 30 skip); the LC-D2 test is ok 1093 |
| 6 | `upgrade-check.sh origin/main` | PASS; the baseline's N-1 tests 47 / 47 | PASS; 47 / 47 |
| 7 | Backfill rehearsal | pass (below) | n/a |
| 8 | Static checks | pass: no `attendance.mark` capability in `apps/web/src` (the word-bounded grep finds nothing; the looser one finds only the audit action `rtt.attendance.marked` and a comment); `CONSENT_ORIGINAL_DELETION` empty by default in `docker-compose.yml`, absent from `scripts/demo/up.sh`, commented out in `.env.example`; `test_190` 5 / 5 | pass; the same |
| 9 | Security review | met (L-35, above) | n/a |
| 10 | Browser E2E, twice | n/a | **119 / 119 twice** (below) |
| 11 | The new screens by hand | n/a | 12 of 12 views fit, no sideways scroll (below) |

The behaviour count is 5 higher than at 81abba0 and 70b137b (1,907 and 1,947): the UAT fixes' tests.

**Skips.** Governance 2: the FR-007 checks of `workspace/`, which gate.sh moves aside. Behaviour 30: 25 need ffmpeg or ffprobe (not on this machine; CI installs them), 4 need SIGTERM (Windows cannot send it), 1 is a readiness check that would reach the network.

**Backfill rehearsal (gate 7)** on `gate_v4_feat_up`, the upgrade check's upgraded baseline (`D:/GML/.tmp/uf-v4-feat/g7-catalog-before.log`, `g7-backfill.log`, `g7-catalog-after.log`):

| Step | Output |
|---|---|
| catalog check before | manifest match; `rttBackfillPreview` {activeTeachers 10, activeWithRttEnrolment 10, inactiveWithEvidence 0, inactiveWithoutEvidence 0}; all 9 invariants 0 |
| `rtt_enrolment_backfill()`, run 1 (`BEGIN; SET LOCAL lock_timeout = '5s'; …; COMMIT`) | closed 0, enrolled 0, withdrawn 0, left_out 0 |
| run 2 | 0, 0, 0, 0 |
| catalog check after | the same preview; all invariants 0; RLS, policies, grants and PUBLIC EXECUTE clean |

The first run already returned zeros because migrating the seeded baseline had run `_post/024`, which enrolled the 10 active teachers. So this proves the backfill repeatable and the invariants held; it does not exercise the withdrawn and left-out paths (the baseline has no inactive teacher). Attempt 1 and the UAT's rehearsal gave the same figures. A rehearsal on production data waits for a dump (P0-02, P0-06).

**Browser E2E (gate 10)** on e77bf2f, a production build (`uat-app.sh build` at 19:00 IST, `D:/GML/.tmp/uat/build-20261029-190017.log`) on the local `gml-demo` stack, `--workers=1 --retries=0`, each run after a fresh `uat-app.sh reset` (`scripts/demo/up.sh --reset --no-app`, then the app):

| Run | phone: 01 / 02 | desktop: 01 / 02 / 03 / 04 / 05 | phone-pages: 06 | Total | Time | Log |
|---|---|---|---|---|---|---|
| 1 | 14 / 18 | 14 / 18 / 15 / 14 / 13 | 13 | 119 / 119 | 5.7 min | `D:/GML/.tmp/uf-browser/e2e-run1.log` |
| 2 | 14 / 18 | 14 / 18 / 15 / 14 / 13 | 13 | 119 / 119 | 5.4 min | `D:/GML/.tmp/uf-browser/e2e-run2.log` |

No failure, skip or flaky test. 119 is the 94 of 20 Oct plus PLAN 9.3's additions (W7, 919f081); the UAT fixes added steps to 02, 03, 04 and 05, not tests.

**Every fixed defect, checked again on screen** (desktop 1366 x 900 and a Pixel 7 phone; specs archived in `D:/GML/.tmp/uat/specs-archive-recheck/uat/`, observations in `D:/GML/.tmp/uf-browser/work/`, screenshots in `D:/GML/.tmp/uat/shots/recheck/`):

| Defect | Result | What was seen |
|---|---|---|
| LC-D2 (critical) | fixed | dawa's raw action POST: 403 in 13 ms with `x-action-redirect` back to the quiz; signed out: 401 in 6 ms to sign-in. In the browser the Forbidden page showed after 210 ms (desktop) and 197 ms (phone); signed out, the sign-in page after 233 ms. No submission was saved. Connections on :3101 stayed at 0 to 7, and the app log had no "failed to forward action". tsering's normal submit still reached her result |
| M1 (WT-01, RL-D5, TR-D9) | fixed | rinchen's Session material: the module "Reading for meaning in Classes 3 to 5", two lessons, the reading (opens Wikipedia in a new tab), no form. tsering: Home's Open quizzes 1; the quiz on `/rtt` and her subject page; 4 questions, 100% pass; then Open quizzes 0 and "1/1 quizzes passed". padma: Open quizzes 1 |
| M2 (TR-D3, WT-06) | fixed | Minutes on Phuntsog's Absent row: the URL keeps no `?error=`; the alert reads "Minutes count only for someone marked Present or Late. Clear the minutes of Phuntsog Wangyal, or change their mark. Nothing was saved."; every typed value stays; a reload shows nothing saved; pressing Enter in the box keeps it too; after clearing it, "Saved: 2 marks changed." |
| WT-05 (TR-D6, PL-08) | fixed | stanzin's and deachen's read-only sheet: "Participants (3)", in hi "प्रतिभागी (3)" and bo "ཞུགས་མི། (3)"; the RTT sheet still says "Teachers (10)" |
| M3 (ONB-D1, PL-02) | fixed | "1 created, 0 linked, 1 enrolled, 1 unchanged, 1 with errors"; the new row "Login created" and "Enrolled in this cohort"; the CSV report and the `bulk_import` audit row agree ({rows 3, enrolled 1, created_login 1, unchanged 1, error 1}); the same file again: "0 created, 0 linked, 0 enrolled, 2 unchanged, 1 with errors" |
| M4 (MEN-D1, WT-08) and MEN-D4 | fixed | On a fresh demo Tsering's card reads "1 meeting" with no last date (hi "1 बैठक"); a meeting held on 26 Oct gives "2 meetings · last 26 Oct", never "last 4 Nov"; marked missed and held again, the card follows; the repository's mentor page agrees. One assertion of the re-check spec failed on its own wording (it expected "Q1 · 1 meeting"; Q1 is a separate chip) and was not rerun, so the meetings were not changed twice |
| WT-09 (access D5) | fixed | Go home is white on teal, 4.91:1 at rest and 6.91:1 hovered; the Not found page's button the same; the landing page's Sign in 15.67:1 |
| WT-04 (access D6, ONB-D4) | fixed | After Create account the password box is empty (its length read, never its value), as are e-mail, name and role, and Link to says "Nobody yet" |

Re-check specs whose own expectations or locators were wrong were corrected and run again (LC-D2, WT-01, TR-D3 on the phone); the product behaviour is reported as first seen, and no gate was rerun.

**The new screens by hand (gate 11)**, after the E2E runs (`D:/GML/.tmp/v-handcheck-uf/`):

| Screen | Persona | Desktop 1366 x 900 | Phone (Pixel 7) |
|---|---|---|---|
| 1 Read-only attendance sheet (Webinar 1) | stanzin | fits, overflow 0: "Participants (5)", the read-only note, who marked and when, no inputs (`1-attendance-readonly-desktop.png`) | fits, overflow 0 (`1-attendance-readonly-phone.png`) |
| 2 `/approvals` | stanzin | fits, overflow 0: "Nothing is waiting for your decision." (`2-approvals-desktop.png`) | fits, overflow 0 (`2-approvals-phone.png`) |
| 3 Cohort completion block, Tashi (ASCEND 0.1) | superadmin | fits, overflow 0: "Automatic completion is off…", "1 of 3 (33%)", "Still needed: ASCEND Phase 1, School improvement plan"; the Reason placeholder is clipped (CMP-D3) (`3-cohort-completion-desktop.png`) | fits, overflow 0; the row wraps and both buttons are reachable (`3-cohort-completion-phone.png`) |
| 4 Consent retention | superadmin | fits, overflow 0: "No originals are due for deletion."; its back link has no arrow (known low i) (`4-consent-retention-desktop.png`) | fits, overflow 0 (`4-consent-retention-phone.png`) |
| 5 Onboarding page and report | progadmin | fits, overflow 0: "1 created, 0 linked, 1 enrolled, 1 unchanged, 0 with errors" (`5-onboarding-page-desktop.png`, `5-onboarding-report-desktop.png`) | fits, overflow 0; the report's Outcome and Message columns scroll inside their card (ONB-D3, ONB-D9) (`5-onboarding-page-phone.png`, `5-onboarding-report-phone.png`) |
| 6 Tashi's designation form | tashi | fits, overflow 0: "Your designation", ZEO, Save (`6-profile-designation-desktop.png`) | fits, overflow 0 (`6-profile-designation-phone.png`) |

The re-check found the UAT's cosmetic RL-D9 again on the new seeded link: every RTT reading on the subject page carries a hard-coded "PDF" badge, the Wikipedia link included. Its one new fault is cosmetic: the consent retention page's back link has no arrow. Both are known low i.

**Failures in the counted V:** none. No gate failed, no E2E test failed, and nothing was rerun. Commit memory at the start of the browser work: 23.5 of 33.6 GB. The demo was reset at 19:32 IST and left running on :3101 (`D:/GML/.tmp/uat/reset-20261029-193250.log`).

**Not run anywhere:** CI (nothing is pushed), staging, a production dump, a real phone, Firefox and Safari, screen readers, video transcoding, WhatsApp, e-mail, backups and restore.

### Exit criteria (PLAN 9.4)

| Criterion | Holds? | Evidence |
|---|---|---|
| Every gate in 9.1, on both final commits | Yes | The counted V above: gates 1 to 8 on b515574 and e77bf2f, 9 by L-35, 10 and 11 on e77bf2f. Gate 7 rehearses on seeded data only |
| E2E passes twice | Yes | 119 / 119 twice on e77bf2f |
| No open critical, high or medium security finding | Yes | Gate 9: the 7 findings are fixed; the delta review left 2 lows (one fixed, one known low b); the UAT-fix review's 3 mediums and 1 low are fixed. The UAT's ten open mediums (M5 to M14) are product defects, not security findings; M7 touches the no-self-review rule and is an open owner question |
| DOC-F and DOC-I describe the result, name commits and tests, and describe nothing as released | Yes, once DOC-F part 2 (`task/doc-f2`) and DOC-I part 2 (`task/doc-i2`, e8a9cd9 and d6af758) are both merged (the lead's next P6 merge) | Until then integration's feature list (DOC-I) still has the out-of-date status lines the UAT names (WT-14). DOC-I part 2 rewrites them: its section 5 names b515574, e77bf2f and the UAT, and the Markdown no longer has 6ae7e9e, "not yet been updated" or "have not been walked" |
| Section 8's items listed as open, not done | Yes | `release-readiness.md`, PLAN section 17 |

The commits after V (DOC-F part 2, DOC-I part 2 and the P6 merge that carries them) change documents only. The governance and scripts suites, which read these documents, passed on each branch: `task/doc-f2` governance 1,708 tests, 1,706 pass, 0 fail, 2 skip, and scripts 145 / 145 (`D:/GML/.tmp/doc-f2-fix/gov.log`, `scripts.log`); `task/doc-i2` governance 1,712 tests, 1,710 pass, 0 fail, 2 skip, and scripts 145 / 145 (`D:/GML/.tmp/doc-i2/governance.log`, `scripts.log`). The lead re-runs both on the merged integration head. The counted V on b515574 and e77bf2f (L-42) stands for these commits.

### Verdicts

- **Local demo: ready**, on integration e77bf2f, once this document set reaches the integration checkout (the demo script's corrections are in it). The critical defect and the four before-the-demo mediums are fixed and checked on screen; the open faults a presenter can meet are named in `docs/demo/DEMO-SCRIPT.md`.
- **Release: not ready.** Nothing is pushed, merged into `main` or deployed. A release still needs: PLAN section 8's external approvals (the owner's approval to migrate production, staging P0-02, push, CI, merge and deploy P0-01, P0-03, P0-05 and P0-09, the retention policy and legal review, reviewed Hindi and Bhoti, e-mail delivery, DR copies, GML's RTT cycle, BQ-29); IT's read-only catalog check on production (P0-06, with `appFunctionsExecutableByPublic` reading 4) and a rehearsal on a restored dump (`release-runbook.md`); a first CI run; the owner's answers to the twelve open questions in `decisions.md`, or acceptance of the defaults; a decision on which of the UAT's open mediums and lows must be fixed first; and the known lows of PLAN section 17.2 recorded or closed.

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
