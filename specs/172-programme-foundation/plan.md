# GOLDENMILE LMS — CURRENT STATE AUDIT & NEW REQUIREMENTS INTEGRATION MASTER PLAN

> Read-only audit and plan, 17 Oct 2026. **Nothing has been implemented, migrated, committed or changed.** Code baseline: GitHub `origin/main` = `fcf6535` (9 Oct 2026, the deployed code). Evidence is `path:line` at that commit. Paths are relative to `apps/web/src` for app code and `packages/db/src` for schema unless shown in full.

## Context

Goldenmile wants the live LMS, which today runs only the RTT programme, extended with:
- teacher posting history;
- programme-specific roles: trainer, assistant trainer, indigenous trainer, training observer, mentor and volunteer, where one person may hold several;
- richer training records;
- a second programme, **ASCEND**, for education leaders.

This report:
1. establishes what actually exists;
2. maps every requirement in Document B to code evidence;
3. recommends the simplest safe architecture;
4. lays out a phased, testable roadmap for approval.

**Sources**
- Document A: `Downloads/Goldenmile LMS — Product & Readiness Brief.pdf` (16 Oct 2026, 6 pp).
- Document B: `Downloads/GML LMS (Roles and Responsibilities).docx` (16 Oct 2026).
- Both were read in full.

**Method (read-only throughout)**
- 11 audit agents covered architecture, auth, people data, programme data, migrations, RTT, mentorship/observation/teaching, admin/reporting/i18n, video/storage, frontend and quality. They made about 1,050 file reads.
- 4 adversarial verifiers re-checked every matrix row against the code, and corrected 11.
- 5 independent architecture designs were integrated into one.
- An external-style critic flagged 29 gaps, all addressed below.

**Evidence limits**
- **Production database.** The production Supabase project is **not reachable**: the connected Supabase account lists only unrelated Snowkap projects.
- **Unverified as a result:** production schema drift, RLS state, JWT expiry, the access-token-hook setting and data volumes.
- **Local copy.** The local Supabase copy (`supabase_db_gml-local`, PG 17.6) was checked with catalog-only queries. It matches the repo exactly: 44/44 migrations with matching hashes, 17/17 `_post` files, and 61 public tables, all with RLS on.

## Business decisions already given (17 Oct 2026)

| # | Decision | Answer |
|---|---|---|
| BD-1 | Who signs in | ASCEND participants, trainers and assistant trainers (including indigenous trainers), observers of training and volunteers **all sign in** |
| BD-2 | Posting-history precision | **Years only** (e.g. 2020–2023); the current posting is open-ended |
| BD-3 | ASCEND v1 scope | **Tracking only**: profile, consent, cohort/version, phases 1–3, attendance, webinars, assignments with review status, progress, completion. Content stays outside the LMS |
| BD-4 | Indigenous-trainer certification | **Record it and require it** before assignment as an indigenous trainer |

---

## A. Executive Assessment

**Overall maturity.**
- The product is a well-engineered single-programme LMS, with honest tests and a careful deploy script.
- It has a working end-to-end core:
  - Supabase Auth with forced first-password change;
  - a 34-entity no-code admin registry with CSV;
  - training attendance, quizzes, SCORM 1.2 and teach-back review;
  - classroom observation cycles, mentorship and teaching records;
  - a generic approvals engine;
  - a resilient video pipeline (TUS, WhatsApp, Postgres job queue, HLS).
- Weaknesses are concentrated in five places:
  - the **identity model**: one global role per person;
  - the **single-programme assumption**;
  - **audit durability**: written after commit;
  - **release process**: the real deploy path is not in the repo, and QA has been run on the live database;
  - a handful of confirmed defects.

**How well the new requirements fit.** About a third of Document B is partly supported by reusable pieces:
- attendance;
- mentor pairings, meetings and quarterly forms;
- lesson plans, classroom observations and video evidence;
- the approvals queue;
- the teach-back review pattern.

The rest is genuinely new: posting history, programme-scoped roles, cohorts and enrolment, certification, training-session staffing and observation, assignments, completion and the whole ASCEND profile.

**Of 93 traced requirements:**

| Status | Rows |
|---|---|
| IMPLEMENTED AND VERIFIED | 4 (one is a design pattern) |
| IMPLEMENTED BUT INCOMPLETE | 9 |
| PARTIALLY IMPLEMENTED | 15 (one partial for RTT only) |
| NOT IMPLEMENTED | 50 |
| DEFECTIVE / INCONSISTENT | 9 |
| REQUIRES BUSINESS CLARIFICATION | 5 |
| UNVERIFIED | 1 (production schema) |

**Can the architecture support RTT and ASCEND?**
- **Yes, without a rewrite, a second database or new auth.** The recommended shape is a thin shared programme spine (programmes, cohorts, programme-scoped phases, enrolments), plus programme-scoped staff assignments that sit beside the unchanged global role.
- Specialised RTT behaviour stays as it is. ASCEND is tracking-only.
- All change is additive and backward-compatible: existing IDs, tables and RTT flows are preserved.

**Major architectural concerns (all evidenced):**
1. **One login means one global role** (`schema/identity.ts:55`; `_post/004_access_token_hook.sql:86`). Every visibility helper branches on it.
2. **"Not a teacher" means programme-wide staff.** This holds in `lib/rtt/scope.ts:105` and `lib/teaching/visibility.ts:42`. Any new role would inherit every teacher's phone number.
3. **A transfer overwrites history.** `teachers.school_id` is a single overwritten column (`schema/geography.ts:49`), and reports re-attribute past records to the new school.
4. **No programme, cohort or enrolment entity.** `phases` are globally unique (`schema/rtt.ts:24,30`).
5. **The audit trail is best-effort,** written after commit (`lib/audit.ts:303-346`).
6. **Changes are effectively irreversible.** Migrations are forward-only, rollback swaps images only, and the real deploy trigger (Jenkins) is undocumented in the repo.

**Recommended integration strategy:**
- **Phase 0 hardening first.** Settle what a merge deploys, set up a real staging, merge PR #23, add a populated-database upgrade CI, and release the redesign.
- **Then seven additive schema releases (R1–R7), one at a time:**
  - R1: least-privilege fixes and a new inert base role `member`.
  - R2: the programme spine.
  - R3: posting history.
  - R4: training delivery and BD-4.
  - R5: ASCEND and consent.
  - R6: assignments.
  - R7: completion, mentoring records and reports.
- **Branch work** in lib, schema and tests can start on day 1.

**Top five risks**

| # | Risk | Mitigation |
|---|---|---|
| 1 | An irreversible migration reaches production unrehearsed, because the deploy path is unclear | P0-01, P0-02, P0-07 |
| 2 | Privilege escalation when new roles appear | Allow-lists ship before `member` is assignable: ADR-08, F1-01..03, F1-07 |
| 3 | Production schema drift, which is unverifiable here | P0-06 read-only catalog check |
| 4 | The connection pool (15 slots) is exhausted by per-request authorization reads | PR #23 merged first |
| 5 | Unclear business rules turn into rework: certification, completion, consent and visibility | 48 business questions (BQs), 13 of them MVP-blocking (H.2) |

**Effort and first milestone.**
- **MVP:** about **97–158 engineer-days** (medium confidence), plus 3–6.5 IT days.
- **Elapsed time:** with two engineers, roughly 13–21 weeks elapsed.
- **First milestone:** **Phase 0 complete, then R1 live**. Five roles unchanged, the system deny-by-default for any new role, and per-request revocation in place.
- **Next action:** see H.8.

---

## B. Verified Current-State Architecture

### B.1 Actual technology stack (fcf6535)

| Layer | Verified | Evidence |
|---|---|---|
| Monorepo | pnpm 10.33.4, Node ≥22. `apps/web`, `apps/worker`, `packages/db`, `packages/shared`. `packages/ui` is an empty placeholder (nothing imports it) | root `package.json`; `packages/ui/package.json` |
| Web | Next.js **16.2.6** App Router, React 19.2.4, next-intl 4.13 (en/hi/bo, 3,924 keys per locale, full parity), Tailwind 4.3. 85 pages, 33 route handlers, 37 `"use server"` files | `apps/web/package.json`; `git ls-tree` |
| Data access | drizzle-orm 0.39.3 over **pg 8.21** (node-postgres). The app connects as owner `postgres`, which bypasses RLS. A module-level pool per server chunk is what PR #23 fixes | `packages/db/src/client.ts:10,25-45,133-135` |
| Auth | Supabase Auth via `@supabase/ssr` 0.12.7. Password sign-in plus a throttle. Email magic link sits behind `AUTH_EMAIL_ENABLED=false`. The custom access-token hook adds one `user_role` claim | `auth.ts:105-165`; `lib/auth-email.ts:28-30`; `_post/004:86` |
| Storage | 5 **private** buckets: videos-original, videos-hls, posters, pdfs, scorm-packages. There is no SELECT policy; reads use service-role signed URLs or a proxy | `_post/005:42-142`; `packages/shared/src/storage/buckets.ts:14-25` |
| Worker | Node 22 running TS via `tsx`, plus ffmpeg. A Postgres job queue (SKIP LOCKED, 15-min lease, backoff, dead-lettering, reaper) runs transcodes, WhatsApp fetch and the upload reconciler | `apps/worker/src/index.ts:125-387`; `packages/db/src/queue.ts` |
| Runtime | docker compose: `caddy`, `app`, `worker`, plus a one-shot `migrate` that must finish before app and worker start | `docker-compose.yml:3-355` |
| Migrations | Custom runner. All pending numbered files run in **one transaction**; the drizzle journal compares timestamps only and never checks hashes. Then ledgered `_post/*.sql` files, then `_post/always/*` on every deploy. Forward-only, with no down scripts. `seed_all` runs on every deploy, but demo data **and phases are inserted only on an empty database** | `packages/db/scripts/migrate.ts:17-151`; `scripts/check_migration_reversible.mjs` (placeholder); `packages/db/src/scripts/seed.ts:53-58` |
| Tests | node:test + tsx. governance 159 files (source regex), behaviour 246 (real Postgres), scripts 9, integration smoke 1 | `package.json:15-26` |
| CI/CD in repo | `test.yml` (lint, typecheck, build, governance, behaviour on **PG 16.4**, images), `release.yml` (tag → GHCR), `deploy.yml` (**tags only**: release → staging; manual → production) | `.github/workflows/*` |
| Actual deploy | **UNVERIFIED.** No Jenkinsfile on any ref. An external Jenkins "GML-Staging" job is named only in the PR #23 branch (`origin/fix/db-pool-one-per-process:packages/db/src/client.ts:20-23`). The deployed commit is untagged `main`. The only tag, `v1.0.0-rc.1`, is 39 commits behind | `git describe fcf6535` = `v1.0.0-rc.1-39-gfcf6535` |

### B.2 Verified architecture diagram

```mermaid
flowchart LR
  B[Browser / phone] -->|HTTPS| C[Caddy 2.8<br/>TLS, HSTS]
  C --> W[Next.js 16 app<br/>proxy.ts policy + CSP nonce<br/>pages, server actions, API routes]
  W -->|Drizzle / pg as owner 'postgres'<br/>app-layer authorization only| PG[(Supabase Postgres<br/>60 app tables, RLS on, 0 policies)]
  W -->|getClaims JWT; admin API with service role| AU[Supabase Auth]
  AU -->|custom_access_token_hook<br/>single user_role claim| PG
  W -->|service role: signed URLs, PDF/SCORM writes| ST[(Supabase Storage<br/>5 private buckets)]
  B -->|TUS upload with user JWT<br/>server-reserved key only| ST
  B -->|signed HLS segments 30 min–6 h| ST
  WK[Worker: queue loop, ffmpeg,<br/>WhatsApp fetch, reconcile] -->|jobs table SKIP LOCKED| PG
  WK -->|service role| ST
  META[WhatsApp Cloud API] -->|HMAC-signed webhook| W
  WK -->|Graph API v25 media + replies| META
  M[migrate one-shot] -->|numbered + _post + always| PG
  J[Jenkins 'GML-Staging'] -.->|UNVERIFIED: builds main| C
  GH[GitHub Actions deploy.yml] -.->|tag-only path; not what runs| C
  SMTP[SMTP] -.->|dashboard only; AUTH_EMAIL_ENABLED=false| AU
```

- **Solid edges** were traced in code.
- **Dashed edges** come from docs or commit text only.
- **WhatsApp** is coded but has **never carried real Meta traffic** (`docs/verification.md`).

### B.3 Frontend architecture

- **Access layers:**
  1. The `proxy.ts` POLICIES table (`:72-98`) is coarse:
     - `/admin` and `/progress` are admin-only;
     - everything else only requires a sign-in;
     - `/api` has no policy.
  2. The `(authenticated)` layout.
  3. Page-level `requireRole` (`lib/guards.tsx:16-25`).
  4. DB-backed section gates for observation, mentorship and audit (`lib/gates.ts:90`).
- **Navigation** is `config/nav.ts`, keyed by **one** `RoleName` (`:40 NAV_BY_ROLE`, `:300 TABS_BY_ROLE`). There is no role switcher.
- **Reusable patterns:**
  - the zod-driven admin registry;
  - `useActionState` forms (two divergent `ActionForm` components);
  - `SubmitButton`;
  - device-detected mobile shells, `MobileEntityCardList` and the mobile runners;
  - localStorage draft resilience;
  - next-intl namespaces with en/hi/bo parity tests.
- **Gaps:**
  - no self-service profile edit (`settings/settings-form.tsx:272-283`);
  - no enrolment, cohort, trainer, volunteer or ASCEND screens;
  - no `loading.tsx`.
- **Unreleased redesign** (`D:\GML\gml-redesign`, branch `redesign/integration`, local only, never pushed):
  - 96 frontend files changed against fcf6535: 67 committed and 55 uncommitted (counts as of 17 Oct, and may change).
  - Among them: `config/nav.ts` (`PRIMARY_NAV` etc., still single-role), the dashboard, settings, the admin index `DATA_GROUPS`, and the help files.
  - Its "Programmes" destination means observation plus mentorship (`gml-redesign config/nav.ts:393`), which clashes with the new programme concept.
  - It touches **no** lib, db, proxy, entity or action file. That means no overlap with the data and authorization work, but heavy overlap with the screens the new UI needs.

### B.4 Backend architecture

**From screen to data**
- Server actions and route handlers call `lib/*`, which runs Drizzle in a transaction.

**Authorization (application layer only)**
- `requireRole` / `requireApiRole`.
- Ownership asserts in `lib/authz.ts` (404 on denial).
- List predicates in `lib/visibility.ts` and `lib/teaching/visibility.ts`, which default to `DENY_ALL` for unknown roles.
- `lib/rtt/scope.ts`.
- Section gates, re-checked inside every gated action.

**Approvals**
- A generic engine with 6 item types.
- Submit and decide run in one transaction, with compare-and-set and `canDecide`/`approverUserIds` hooks (`lib/approvals/index.ts:51-163`).
- Caveat: it lists up to 200 rows *before* the `canDecide` filter (`:221,230`).

**Audit**
- Append-only, via triggers and revokes (`_post/001,007`).
- But written **after commit and fire-and-forget**, with errors swallowed (`lib/audit.ts:132-187,303-346`).
- Approvals also audit after their transaction (`lib/approvals/index.ts:81,139`).

**Other**
- Notifications are in-app only and written per recipient's language. There is no scheduler.
- Server actions are capped at a 1 MB body (no `bodySizeLimit`).

### B.5 Supabase / data architecture (as built)

- **Identity.** `public.users` is linked 1:1 to `auth.users`. It holds `email NOT NULL UNIQUE`, `name`, `hindi_name`, `phone` (E.164 via the admin editor) and **one** `role` enum value: teacher, observer, mentor, programme_admin or super_admin (`identity.ts:50-55`; `enums.ts:4-10`).
- **Roster rows:**
  - **`teachers`**: `full_name`, `hindi_name`, `phone` (free text, not normalised), `school_id NOT NULL` RESTRICT, a nullable partial-unique `user_id`, `current_phase_id` (stored, editable and filterable but **gates nothing**), and free-text `joined_phase` and `subject_specialism`.
  - **`mentors`**: `name`, `hindi_name`, `base_location`, `bio`, `expertise_areas` and `user_id`. There is **no phone column** (`mentorship.ts:22-36`).
  - **Observers** have no table: `observation_cycles.observer_id → users` with role `observer`.
  - One login *can* hold both a teacher row and a mentor row (migration 0033), but account pickers filter by role (`admin/entities/teachers.ts:62`, `mentors.ts:44`). No code path uses the combination.
- **Geography** is `districts → zones → schools`. There is no State/UT and no school type. `schools.zone_id` is editable.
- **Programme:**
  - The only programme datum is the singleton `system_settings.programme_name` / `academic_year` (`systemSettings.ts:34-36`).
  - `phases` are global, with UNIQUE(label) and UNIQUE(sequence) (`rtt.ts:24,30`).
  - The RTT tree is phases → terms → rtt_subjects (place: district XOR zone or programme-wide) → modules → lessons, plus readings, sessions, attendance and progress.
- **Training records:**
  - `rtt_sessions` has no trainer, venue, mode, status or cohort. The type is free text. The facilitator is shown from `notes` (`rtt.ts:92-108`; `rtt/online/synchronous/page.tsx:103-104`).
  - `rtt_attendance` is keyed by `teacher_id`, marked by admins only. Its roster is derived from the teacher's **current** school (`lib/rtt/attendance.ts:97-99,265-287`).
  - Quiz, SCORM and progress records are keyed by `user_id`.
- **Effective dating exists in one place:** `mentor_pairings` has `started_at`, `ended_at` and `status`, and is the pattern to copy. But the 0018 comment's "one active pairing per teacher" is **not enforced**.
- **Polymorphic links without FKs:**
  - `video_submissions.context_id` (6 contexts), `approvals.item_id` and `notifications.entity_id`.
  - `mentor_meetings.recording_video_id` and `rtt_lessons.video_id`. Comments claim these two are FKs, but no constraint exists.
- **RLS:**
  - On for every public table, with **zero policies** (`_post/always/001`). This closes PostgREST.
  - The app bypasses RLS as owner, so authorization lives entirely in application code.
  - Storage has upload-only policies on `videos-original`, keyed by the user's uid prefix plus a server reservation (`_post/013`, which hard-codes `kind='video_original'`).
- **Drift:**
  - Snapshots for migrations 0022–0037 are missing; `tests/behaviour/drizzle-snapshot.test.ts` guards against drift.
  - **Production drift: UNVERIFIED.**

### B.6 Deployment architecture

- **deploy.sh** (verified) runs these steps in order:
  1. toolchain and `.env` checks;
  2. a restore-drill gate that runs the drill itself when due and refuses past 30 days;
  3. build;
  4. **migrate before anything serving changes**;
  5. tag `:previous`;
  6. bring the stack up;
  7. health check through Caddy;
  8. seed;
  9. verify-auth;
  10. smoke tests (`scripts/deploy.sh:179-639`).
- **Backups.** A deploy backs up only when the drill is due (`:341,352-356`).
- **Rollback.** `rollback.sh` swaps **images only**.
- **Restore drill.** It covers the database only (`storage_verified:false`), and the bucket list is hard-coded (`backup.sh:248`, pinned by `tests/scripts/backup-sh.test.mjs:235`). `lib/health.ts:94-97` fails if any bucket in `BUCKETS` is missing.
- **Single points of failure:**
  - one EC2 host;
  - no alerting or metrics (`docs/operations.md:241-259`);
  - pooler TLS is encrypted but unauthenticated by default, because `docker/supabase-ca.crt` is committed at 0 bytes.

### B.7 Existing feature inventory (20 areas)

| # | Feature | Status | Implementation and evidence | Defects / limits | Reuse |
|---|---|---|---|---|---|
| 1 | User management and authentication | IMPLEMENTED BUT INCOMPLETE | Password sign-in, forced first change, admin-created accounts, request-account → approval (`admin/users/actions.ts:141-245`; `lib/approvals/account-requests.ts:279-400`) | Email mandatory. No bulk creation. Approval inserts a **duplicate** teacher row instead of linking the roster row, and drops the phone for non-teachers (`account-requests.ts:332-349`) | Base for BD-1 sign-ins |
| 2 | Roles and permissions | DEFECTIVE / INCONSISTENT | Exact-match guards (`packages/shared/src/auth/roles.ts:43-56`). Deactivation is immediate only for admins and teacher records (`auth.ts:121-151,234-265`) | Non-teacher = staff. Deactivated mentor/observer keep access until token expiry (900–3600 s). `mentors.active` is not used by access helpers (`lib/visibility.ts:59-66`); it is applied only on lists | Extend with programme-scoped assignments |
| 3 | Teacher profiles | IMPLEMENTED BUT INCOMPLETE | `teachers` row; read-only `/repo/teacher/[id]` (`page.tsx:93-136`) | No history, school type or self-edit; phone duplicated in two formats | Keep as the RTT roster row |
| 4 | Schools, districts, zones | IMPLEMENTED AND VERIFIED | Registry grids and CSV | No State/UT. Leh/Kargil labels hard-coded in places (`repo-i18n.ts:47-52`) | Reuse; add State/UT |
| 5 | Cohorts and programme enrolment | NOT IMPLEMENTED | "Cohort" appears only in copy (`rtt.json:197-198`) | — | New |
| 6 | RTT phases and content | IMPLEMENTED BUT INCOMPLETE | Content tree; SCORM 1.2; MCQ quiz engine with time limit and attempts; self-reported ticks | Phase gates nothing (`lib/rtt/scope.ts:131`). Phases are global. Ticks are never shown to staff | Phases need a programme key |
| 7 | Trainer / facilitator allocation | NOT IMPLEMENTED | Facilitator is free text in `notes` | Mislabelled | New |
| 8 | Attendance and webinars | PARTIALLY IMPLEMENTED | `rtt_attendance` marked by admins (`attendance/[rttSessionId]/actions.ts:26`) and via grid/CSV (`admin/entities/rtt-attendance.ts:18-31`) | Teachers only; no mode, venue or status | Extend |
| 9 | Assignments, submissions, grading | PARTIALLY IMPLEMENTED | Quizzes; teach-back reviewed via approvals (`lib/approvals/handlers/teach-back.ts:48-97`); grading scales | No assignment entity; non-teachers cannot submit (`teach-back.ts:58-60`) | Approvals engine |
| 10 | Classroom observations | IMPLEMENTED AND VERIFIED | Cycles, stage forms, rubric scores, evidence, sign-off (`lib/observation/*`) | Multiple rubrics can be defined, but nomination always uses the default. The observer form is also writable by the paired mentor or an admin (`observation/[cycleId]/actions.ts:321-326`) | Rubric tables |
| 11 | Mentorship | IMPLEMENTED BUT INCOMPLETE | Pairings, meetings, Q1/Q4 videos, quarterly forms, `current_quarter`, commitments (`mentorship.ts:46-137`) | Meeting duration is TEXT. Cancel hard-deletes (`mentorship/[pairingId]/actions.ts:276`). Progress counters count non-quarterly forms (`page.tsx:297-323`) | Add programme link |
| 12 | Teaching records and lesson plans | DEFECTIVE / INCONSISTENT | Full chain works (`lib/teaching/*`, approvals handlers) | Copy says drafts are private (`i18n/locales/en/teaching.json:228`), but admins (`/teaching/sessions/[id]`) and mentors/observers (`/repo/sessions`, `/repo/outlines`, `lib/teaching/visibility.ts:97-98`) can read them | Keep; fix |
| 13 | Video submissions | DEFECTIVE / INCONSISTENT | TUS, WhatsApp, HLS (`lib/video/upload.ts`; `api/media/playlist/[id]`) | Upload tray never leaves "transcoding" (`components/video/UploadProgress.tsx:80-98`). Session delete orphans videos with no warning (`admin/entities/sessions.ts`; `admin/delete-effects.ts:54-98`). No deletion or retention | Evidence pattern |
| 14 | Completion and certification | NOT IMPLEMENTED | Per-item completion only. Help text claims certification exists (`en/help.json:161-181,201`) | Docs contradict code | New |
| 15 | Administration and CSV | IMPLEMENTED BUT INCOMPLETE | 34 entities, **32 writable** (approvals and account-requests are read-only); CSV with name resolution and per-row savepoints (`admin/registry.ts:47-96`; `csv.ts:281-650`) | Validation runs outside the transaction on create and CSV. Exports unfiltered, UUID FKs, no BOM. The PDF read route checks only for a session (`api/media/pdf/[id]/route.ts:36-65`) | Flat new entities |
| 16 | Notifications | PARTIALLY IMPLEMENTED | In-app, localized (`packages/db/src/notify.ts`) | 3 catalogued kinds have no producer; no scheduler | Allocation notices |
| 17 | Reporting and analytics | PARTIALLY IMPLEMENTED | Dashboard KPIs; `/rtt/progress` and `/progress/students` filter by district and zone; filtered audit export | No programme, cohort, phase or completion dimension. RTT staff rows capped at 200 (`lib/rtt/progress.ts:182`) | Extend |
| 18 | Languages | IMPLEMENTED BUT INCOMPLETE | 3,924 keys per locale; per-key English fallback (`i18n/config.ts:107-210`) | hi/bo machine-drafted; no glossary terms for trainer, cohort or consent | All new UI trilingual |
| 19 | Audit and record history | DEFECTIVE / INCONSISTENT | Append-only `audit_log` | After-commit, fire-and-forget. CSV import does not record inserted ids (`csv.ts:617-628`) | Needs in-transaction writes |
| 20 | Release, deploy, rollback | DEFECTIVE / INCONSISTENT | `deploy.sh` and the drill are solid | Deploy path not in repo; untagged main live; live-site QA was done on the production database (per the 9 Oct QA records in `D:\GML\uat`); PR #23 unmerged; DevOps R-1 open | Phase 0 |

### B.8 Reusable assets the new work should build on

- `mentor_pairings` effective dating (`mentorship.ts:52-54`).
- The approvals engine, with `canDecide` / `approverUserIds` hooks.
- The teach-back submit → review pattern.
- `AdminEntity.validate` / `guardMutation` / `piiAudited` (`admin/types.ts:90-138`).
- The compare-and-set account link (`admin/users/link.ts:26-39`).
- The E.164 phone editor (`admin/users/actions.ts:466-524`).
- The files registry, which already allows `pdf` and `attachment` kinds (`videos.ts:50-53`).
- The storage reservation pattern (`_post/013`).
- The `attendance_status` enum.
- District/zone place resolution (`lib/rtt/scope.ts:74-133`).
- Seeded reflection forms, including the Endline survey (`seed_forms_misc.ts:251-290`). These are pairing-bound.
- `users.default_locale` / `user_prefs.ui_language`. These are UI language, related to but distinct from training language.

### B.9 Branches and release status (verified via `gh`/`git`, 17 Oct)

| Item | State |
|---|---|
| `origin/main` | `fcf6535`, the merge of PR #22. This is what is deployed, per earlier sessions; the Jenkins job itself is not visible |
| Open PRs | **#23**: one Postgres pool per process plus deploy retries. Needed for staging; it rebases cleanly (none of its 6 files changed since its base `598da39`). **#24–#27**: test isolation and false passes. #24 and #25 conflict in the WhatsApp tests, so merge #24 first. **#2**: stale |
| Redesign | `redesign/integration` = fcf6535 + 11 commits + 55 uncommitted files. Local only |
| Local main checkout | `D:\GML\lms-app` is detached at `d6785f6`, 7 commits behind main. Do not read it as current |

### B.10 Verification limitations

1. **Production.** Production Supabase was not accessible. Drift, RLS state, hook settings, JWT expiry, signing algorithm, Postgres major version and volumes are all UNVERIFIED.
2. **Nothing executed.** No tests, builds or app runs were executed in this audit. Behaviour was established by tracing code. Runtime evidence for the teacher and admin flows (T1–T8, A1–A16) comes from earlier UAT sessions (5–14 Oct).
3. **Deployment.** Jenkins, GitHub branch protection and environment secrets were not visible.

---

## C. Existing vs New Requirements Matrix

### C.1 How to read this

- **Requirement IDs** are stable. "Doc B" points to the source line. BD-n are the owner decisions. ADR-n is in Section F; task IDs are in Section G.
- **Categories:**
  1. Fully supported, no change.
  2. Exists, needs UI exposure.
  3. Needs backend changes.
  4. Needs schema changes.
  5. Entirely new.
  6. Needs business clarification.
- **Priorities:**
  - **P0**: foundation or blocker.
  - **P1**: MVP.
  - **P2**: MVP, later release.
  - **P3**: post-MVP.
- Statuses include all verifier corrections. A row whose own evidence shows a defect is never marked VERIFIED.

### C.2 Traceability matrix

**Identity and access**

| ID | Prog | Requirement (source) | Current implementation · evidence | Status | Gap → approach (ADR · tasks) | Acceptance (test) | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| IA-01 | Both | One person may hold several roles by programme and assignment (Doc B 1.C) | Single `users.role`; single JWT claim; helpers branch on `actor.role`; account pickers filtered by role · `identity.ts:55`; `_post/004:86`; `lib/visibility.ts:34,100-145`; `admin/entities/teachers.ts:62` | NOT IMPLEMENTED | No programme-scoped role → `programme_staff` + `session_staff` + per-request `actorContext` (ADR-02/05/07 · RT-12, RT-14, RT-19) | A teacher with an indigenous-trainer row gets teacher nav plus Training. Revoking it denies the next request (`nav-merge`, `role-deactivation`) | P0 | 4 |
| IA-02 | Both | Trainers, assistants, indigenous trainers, training observers, volunteers and ASCEND participants sign in (BD-1) | Login works (`app/login/actions.ts:21-27`), but there are only 5 roles. request-account offers 3 (`lib/approvals/handlers/account-request.ts:30`) | PARTIALLY IMPLEMENTED | No least-privilege base role → inert `member` role (ADR-02 · F1-06, F2-04) | An admin creates a member login. A member with no grants sees only Home, Inbox and Settings (`role-member-deny`) | P0 | 4 |
| IA-03 | Both | Ending a role or assignment, or deactivating, takes effect immediately | Only admins and teacher records are re-checked per request. Non-admin role changes revoke nothing (`admin/users/actions.ts:313-323`) · `auth.ts:121-151` | DEFECTIVE / INCONSISTENT | `actorStatus` for every role (ADR-07 · F1-04) | A deactivated mentor, observer or member with a valid token is refused on the next request (`role-deactivation`) | P0 | 3 |
| IA-04 | Both | New roles get least privilege, with no access to the teacher directory or phones | `role !== 'teacher'` means staff · `lib/rtt/scope.ts:105`; `lib/teaching/visibility.ts:42`; `repo/teachers/page.tsx:59-65,114-132` | DEFECTIVE / INCONSISTENT | Explicit allow-lists before `member` exists (ADR-08 · F1-01..03, F1-07) | A sentinel role is denied everywhere; the 5 roles are unchanged (`proxy-role-matrix`) | P0 | 3 |
| IA-05 | ASCEND | Leaders identified by name and contact number; phone-only sign-in? | `email NOT NULL`; no phone OTP · `identity.ts:50` | REQUIRES BUSINESS CLARIFICATION | BQ-22 (blocks R4/R5) | Decision recorded in P0-11 | P0 | 6 |
| IA-06 | Both | Onboard many people at scale | Logins are created one at a time. Approval duplicates the teacher row and drops the phone · `account-requests.ts:332-349` | PARTIALLY IMPLEMENTED | Bulk login creation from roster rows plus an approval fix (F2-07, DF-04; BQ-39) | Create N logins from selected rows with must-change, linked by compare-and-set, each audited | P1 | 3 |
| IA-07 | Both | Separate identity, system role, membership, programme role, session duty, allocation, designation and certification (owner constraint) | Role, permission and programme duty are one value | NOT IMPLEMENTED | Concept map (D.2), plus governance tests that designation and engagement never drive authorization | Governance test fails if designation or engagement reaches an authz path | P0 | 4 |

**Teacher profiles**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| TP-01 | RTT | Name and contact details (Doc B 1.B) | `teachers.full_name/hindi_name/phone`. Phone is unnormalised free text (`admin/entities/teachers.ts:41-43`), while `users.phone` is E.164. No self-edit (`settings-form.tsx:272-283`) | IMPLEMENTED BUT INCOMPLETE | Show the login email on the profile; normalise phone on write (RT-05/RT-06); self-edit per BQ-12 | Profile shows name, both scripts, phone and email | P2 | 2 |
| TP-02 | RTT | Current school and zone | `teachers.school_id → zones → districts` · `geography.ts:9-49`; `repo/teacher/[id]/page.tsx:102-112` | IMPLEMENTED AND VERIFIED | None. The column stays and becomes "= open posting" (ADR-10) | Posting invariant holds after every release (QR-03) | — | 1 |
| TP-03 | RTT | Previous school, zone and service years via drop-down (Doc B 1.B) | No history · `geography.ts:44-66` | NOT IMPLEMENTED | `teacher_postings`, years only (ADR-10 · RT-01..05) | Nyoma 2022–2023, then Leh 2023–present, both shown with year drop-downs (`teacher-transfer`) | P1 | 4 |
| TP-04 | RTT | Grades currently taught | Teachers record classes at `/teaching/classes` (`classes/actions.ts:31-99`) → `classes.grade`. No year. Stale after a transfer | PARTIALLY IMPLEMENTED | Derive from current-school class links (RT-06, RT-07); BQ-10 | After a transfer, only the new school's grades show | P1 | 3 |
| TP-05 | RTT | Current training participation | `current_phase_id` is stored, editable and filterable (`geography.ts:54-55`; `repo/teachers/page.tsx:123,143`), but gates nothing and there is no enrolment | PARTIALLY IMPLEMENTED | RTT enrolment, backfill and participation card (F2-01, F2-05, AR-03) | Every active teacher has exactly one open RTT enrolment (QR-03) | P1 | 4 |
| TP-06 | RTT | Current mentorship participation | Pairings with status · `mentorship.ts:46-96`. Overlaps allowed | IMPLEMENTED BUT INCOMPLETE | Participation card (AR-03); one active pairing later (QR-05; BQ-28) | Card lists the active pairing | P2 | 2 |
| TP-07 | RTT | Government and private schools (Doc B 1.A) | No school type; copy says every school is government (`en/help.json:60-61,85-86`) | NOT IMPLEMENTED | `schools.management` (RT-01), copy fix (AR-06), BQ-11 | Admin sets the type; copy no longer claims "government only" | P2 | 4 |
| TP-08 | RTT | One profile view: postings plus participation | `/repo/teacher/[id]` shows a single school, pairings, cycles and sessions; no RTT attendance | PARTIALLY IMPLEMENTED | Postings card and participation card (RT-06, AR-03) | Render test shows history, enrolment, roles and certifications | P1 | 2 |
| TP-09 | RTT | RTT is for English teachers | `subject_specialism` is free text · `geography.ts:53` | REQUIRES BUSINESS CLARIFICATION | BQ-36 | — | P3 | 6 |

**Posting and transfer history**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| PH-01 | RTT | Keep every posting across transfers (Doc B 1.B) | Grid and CSV overwrite; only an audit diff remains · `admin/data/[entity]/actions.ts:323-361`; `admin/audit-image.ts:31-41` | NOT IMPLEMENTED | Postings table plus sync trigger, so every writer keeps history (ADR-10 · RT-01, RT-02) | A grid or CSV school edit creates an "auto" posting (`teacher-postings-sync`) | P1 | 4 |
| PH-02 | RTT | Period (years) per posting (BD-2) | None | NOT IMPLEMENTED | `start_year`/`end_year` smallint; `NULL` end = current; year select (RT-01, RT-05) | The years-only case table passes in both the trigger and the pure function | P1 | 4 |
| PH-03 | RTT | Update the current posting without losing history | The edit replaces the school | NOT IMPLEMENTED | Transfer and Correct actions (RT-03, RT-04) | A transfer leaves exactly two postings; a correction leaves one | P1 | 5 |
| PH-04 | RTT | Participation continuity across transfers | Scope, roster, quiz retakes, SCORM launch and staff reports use the **current** school · `lib/rtt/scope.ts:113-126`; `quizzes/[slug]/quiz-scope.ts:23-32`; `lib/scorm/store.ts:74-77`; `lib/rtt/progress.ts:229-230,277-278,313-314` | DEFECTIVE / INCONSISTENT | Records keyed by teacher survive; reports labelled "Current school"; profile timeline (ADR-11 · RT-06). Access to old-zone content (RT-08) gated on BQ-09; attribution on BQ-08 | Transfer test: history visible on the profile; nothing deleted | P1 | 3 |
| PH-05 | RTT | Transfer during an active programme | Stale `teacher_classes` keep the old school's classes writable · `lib/teaching/index.ts:46-61` | DEFECTIVE / INCONSISTENT | Read-time current-school filter; transfer removes old links (RT-07, RT-04) | After a transfer, old learners are invisible (`teaching-links-after-transfer`) | P1 | 3 |
| PH-06 | RTT | Backfill existing teachers without data loss | Only the current school and lossy audit diffs | NOT IMPLEMENTED | `_post/018`: one open posting per teacher, start year unknown, under a table lock with a self-check (RT-02) | Idempotent; exactly one open posting per teacher | P1 | 4 |
| PH-07 | RTT | Bulk import of posting history | Registry CSV validates outside the transaction | NOT IMPLEMENTED | `teacher-postings` entity plus a database overlap trigger (RT-05) | An in-file overlap is reported per line in the user's language | P2 | 4 |
| PH-08 | RTT | Earlier schools outside the partner list | `schools.code` and `zone_id` NOT NULL | REQUIRES BUSINESS CLARIFICATION | BQ-06 (inactive school rows? UDISE code?) | — | P2 | 6 |

**Programme management**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| PM-01 | Both | Programmes (RTT, ASCEND) as entities | Singleton `programme_name` · `systemSettings.ts:34`; "one programme, one deployment" (`docs/architecture.md:207`) | NOT IMPLEMENTED | `programmes`, with a fixed RTT id (ADR-01 · F2-01) | Exactly one RTT programme (QR-03) | P0 | 4 |
| PM-02 | Both | Cohort / version, e.g. ASCEND 0.1 (Doc B 2.C) | None | NOT IMPLEMENTED | `cohorts` (F2-01); BQ-04 (what "version" means) | ASCEND 0.1 can be created; codes unique per programme | P0 | 4 |
| PM-03 | Both | Phase 1–3 per programme | Global unique label and sequence (`rtt.ts:24,30`), inserted once on an empty DB (`seed.ts:53-58`) | NOT IMPLEMENTED | `phases.programme_id` with constant default; per-programme sequence (ADR-09 · F2-01, F2-02) | A non-RTT phase does not change the three RTT phase pages | P1 | 4 |
| PM-04 | Both | Programme membership (enrolment) | None; RTT membership inferred from geography | NOT IMPLEMENTED | `programme_enrolments` + RTT backfill + enrol-on-teacher-insert (ADR-04 · F2-01, F2-05). **BQ-02/03 now MVP-blocking** | Invariant: one open RTT enrolment per active teacher | P0 | 4 |
| PM-05 | Both | Coordination participants list (Doc B 1.D) | Rosters derived from current place (`lib/rtt/attendance.ts:97-99`) | NOT IMPLEMENTED | Cohort roster from enrolments (F2-03, AS-06, AR-01) | Cohort page lists enrolled participants by status | P1 | 4 |
| PM-06 | Both | Trainers assigned to a programme (Doc B 1.A) | None | NOT IMPLEMENTED | `programme_staff` (ADR-05 · RT-12) | Staff row with role, programme and optional cohort | P1 | 4 |
| PM-07 | Both | Programme-aware navigation | Nav keyed by one role | NOT IMPLEMENTED | `navFor(role, ctx)` (ADR-22 · RT-19, AS-08) | Nav identical for users with no grants (`nav-merge`) | P1 | 5 |
| PM-08 | ASCEND | BD-3 boundary: ASCEND stores links, not content | `rtt_sessions.link_or_recording` exists (`rtt.ts:105`) | IMPLEMENTED AND VERIFIED (as a pattern) | Rule: no ASCEND content tables (AS-07) | Schema review shows no ASCEND content tables | — | 1 |

**Trainer and operational assignments**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| TA-01 | Both | Trainer conducts assigned sessions (Doc B 1.C, 2.A) | None. "Facilitator" comes from `notes` · `rtt.ts:92-108`; `synchronous/page.tsx:103-104` | NOT IMPLEMENTED | `session_staff` responsibility `trainer` (ADR-05 · RT-12, RT-16) | Calendar shows staffed trainers, not notes | P1 | 4 |
| TA-02 | Both | Assistant trainer allocation | None | NOT IMPLEMENTED | Responsibility `assistant_trainer` (RT-16) | An assistant can be staffed and listed | P1 | 4 |
| TA-03 | RTT | Indigenous trainer: a certified government teacher who trains while keeping teacher identity | Single role; no certification | NOT IMPLEMENTED | Programme role `indigenous_trainer` on the **same** login (ADR-05/06 · Workflow B) | Teacher pages still work while Training appears | P1 | 4 |
| TA-04 | RTT | Certification recorded and required (BD-4) | Help text only (`en/help.json:161-181`) | NOT IMPLEMENTED | `certifications` + CHECK + triggers on insert **and** update (ADR-06 · RT-12, RT-13, RT-15) | Raw SQL, CSV and grid all refuse an uncertified trainer; certification expired on the session date is refused (`certification-required`) | P1 | 4 |
| TA-05 | RTT | Observer observes training sessions, especially indigenous trainers | Cycles are classroom only (`observation.ts:17`) | NOT IMPLEMENTED | `training_observations` (ADR-13 · RT-20) | Only the staffed observer can author (`training-observation-authz`) | P1 | 5 |
| TA-06 | RTT | Feedback on delivery, pedagogy, content, engagement; recommendations | Classroom stage forms only | NOT IMPLEMENTED | Five fixed fields; rubric scoring deferred (BQ-19) | Submitted record is immutable | P1 | 5 |
| TA-07 | Both | Volunteer assigned per programme to train, assist or observe | None | NOT IMPLEMENTED | `engagement='volunteer'` plus the actual duty (ADR-05; BQ-13) | Volunteer capability equals the duty held | P1 | 4 |
| TA-08 | Both | Trainers record attendance for their own sessions | Admins only (`attendance/[rttSessionId]/actions.ts:26`) | NOT IMPLEMENTED | `canMarkAttendance` (RT-17; BQ-16) | Trainer marks only staffed sessions; other ids return 404 | P1 | 3 |
| TA-09 | Both | Trainer and assistant allocation records and report (Doc B 1.D) | None | NOT IMPLEMENTED | `session_staff` history (soft remove) plus report (RT-16, AR-02) | Report reconciles with raw SQL | P1 | 4 |
| TA-10 | Both | Trainers can open the RTT content they deliver | After F1-01, `member` gets DENY_ALL in `rttScope` | NOT IMPLEMENTED | Additive capability `subject.read` for staffed sessions (RT-21; BQ-40) | Trainer opens the subject of a staffed session only | P2 | 6 |
| TA-11 | Both | Allocate staff before they have a login or email | `programme_staff.user_id` NOT NULL; email mandatory | REQUIRES BUSINESS CLARIFICATION | BQ-22, an R4 blocker | — | P0 | 6 |

**Training records**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| TR-02 | Both | Attendance at offline sessions and webinars (Doc B 1.C/D, 2.C) | Teacher-only; admin-marked; no mode or venue · `rtt.ts:92-150` | PARTIALLY IMPLEMENTED | Extend `rtt_sessions` and `rtt_attendance` (ADR-12 · RT-10, RT-11, RT-17, AS-07) | RTT upsert path unchanged; cross-cohort marks refused | P1 | 4 |
| TR-03 | Both | Training assignments and submissions | RTT: teach-back video only (`lib/rtt/teach-back.ts:53-66`). ASCEND: none | PARTIALLY IMPLEMENTED (RTT) / NOT IMPLEMENTED (ASCEND) | `assignments` + attempts + files (ADR-14 · AS-10, AS-11) | Double submit gives one pending attempt; a frozen attempt cannot change | P1 | 5 |
| TR-05 | Both | Assignment review status (Doc B 2.C) | Generic approvals, 6 types; teach-back is the only training work reviewed (`schema/teaching.ts:109-150`) | PARTIALLY IMPLEMENTED | New item type `assignment_submission`; admin reviewers (AS-12); trainer review gated (AS-13; BQ-17) | Only configured approvers are notified | P1 | 3 |
| TR-06 | RTT | Teacher–mentor allocations | `mentor_pairings` with dates; overlaps allowed; no programme link | IMPLEMENTED BUT INCOMPLETE | Optional `enrolment_id` (AR-04); one active pairing later (QR-05) | Pairing shown on the participation card | P2 | 4 |
| TR-07 | RTT | Mentoring session records with details and progress | Pairing progress exists (`current_quarter`, commitments, `mentorship.ts:57-77`). Per-meeting record is thin; cancel hard-deletes | IMPLEMENTED BUT INCOMPLETE | Typed duration, mode, status, attendance; soft cancel (ADR-21 · AR-04, AR-05) | A cancelled meeting row is kept; counters are correct | P2 | 4 |
| TR-08 | RTT | Lesson plans | Chain works; draft-privacy contradiction (`teaching.json:228` vs `lib/teaching/visibility.ts:97-98`) | DEFECTIVE / INCONSISTENT | DF-01 (decide per BQ-31, then fix the copy or the query) | Behaviour matches the copy | P1 | 3 |
| TR-09 | RTT | Classroom observations | Cycles with forms, rubric scores, evidence, sign-off | IMPLEMENTED AND VERIFIED | No change (per-cycle rubric choice is a future option) | Existing observation tests stay green | — | 1 |
| TR-10 | RTT | Video submissions | Pipeline works; tray and orphan defects confirmed | DEFECTIVE / INCONSISTENT | DF-02 (server-driven tray status), DF-03 (session delete guard and warning) | Tray reaches ready or failed; deleting a session with videos is refused | P1 | 3 |
| TR-11 | RTT | Capstone projects | None | NOT IMPLEMENTED | `assignments.kind='capstone'`, `required_for_completion` (AS-10; BQ-25) | Capstone counts toward completion indicators | P1 | 5 |
| TR-12 | Both | Programme completion / completion status (Doc B 1.D, 2.C) | Only per-item completion (quiz passed, SCORM completed_at, pairing complete) | NOT IMPLEMENTED | Enrolment status recorded by an admin, plus indicators (ADR-15 · AR-01; BQ-25) | Completion rolls back if its audit write fails | P1 | 5 |
| TR-13 | Both | Records linked to teacher **and** programme over time | Linked to teacher/user plus subject or pairing; none to a programme | PARTIALLY IMPLEMENTED | New records carry enrolment or cohort. Existing classroom records are RTT by definition, and their cohort is attributed by the enrolment date window (D.5; BQ-41) | Participation card and reports apply the rule (`programme-reports`) | P1 | 4 |
| TR-14 | RTT | Reflections and evidence of practice | Observation pre/post forms; pairing-bound reflection forms (`seed_forms_mentee.ts`, `seed_forms_misc.ts:251-290`); teach-back video | PARTIALLY IMPLEMENTED | `assignments.kind` reflection / evidence_of_practice (AS-10). Video evidence deferred | A reflection with no review ends at `submitted` | P1 | 5 |
| TR-15 | Both | Webinar participation beyond attendance | No metric | REQUIRES BUSINESS CLARIFICATION | Optional `minutes_attended` and note (RT-10); BQ-26 | — | P2 | 6 |

**ASCEND profiles**

| ID | Prog | Requirement (Doc B 2.B) | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| AP-01 | ASCEND | Name and contact number | `users.name/phone` exist for logins (`identity.ts:51-53`); approval drops the phone for non-teachers | PARTIALLY IMPLEMENTED | `ascend_participants` row (ADR-17 · AS-01, AS-04); DF-04 | Profile without a login is allowed | P1 | 4 |
| AP-02 | ASCEND | School or institution, may be N/A | `teachers.school_id` NOT NULL; no institution entity | NOT IMPLEMENTED | `institution_kind` shape CHECK (school / institution / na); BQ-23, BQ-43 | "na" with no school is valid; "na" with a school is invalid | P1 | 4 |
| AP-03 | ASCEND | Zone, district, State/UT | No State/UT; districts and zones exist | PARTIALLY IMPLEMENTED | `states` + `districts.state_id` (AS-01); BQ-23, BQ-42 | Non-RTT geography leaves RTT pickers unchanged | P1 | 4 |
| AP-04 | ASCEND | Position / designation | None | NOT IMPLEMENTED | `designations` reference table (6 seeded rows); BQ-23 | CSV lookup by label | P1 | 4 |
| AP-05 | ASCEND | Year joined current leadership role | None | NOT IMPLEMENTED | smallint, CHECK ≤ current year | Validation test | P1 | 4 |
| AP-06 | ASCEND | Expected retirement year | None | NOT IMPLEMENTED | smallint, CHECK ≥ joined year | Validation test | P1 | 4 |
| AP-07 | ASCEND | Consent form upload | No consent bucket or policy; PDF route checks only a session | NOT IMPLEMENTED | Private `documents` bucket, `consent_documents`, `/api/documents` (ADR-16 · AS-02, AS-03, AS-05); BQ-24, BQ-44 | Subject 200; admin 200; trainer 404; erased 410; audit failure 503 | P1 | 5 |
| AP-08 | ASCEND | Preferred training language, English or Hindi | Only UI language (`prefs.ts:19`; `identity.ts:61`) | NOT IMPLEMENTED | `preferred_training_language` CHECK en/hi, separate from UI locale | Values limited to en and hi | P1 | 4 |
| AP-09 | ASCEND | Years of leadership experience, where relevant | None | NOT IMPLEMENTED | Nullable smallint 0–60; BQ-23 | Validation test | P2 | 4 |
| AP-10 | Both | One person is both an RTT teacher and an ASCEND participant | Not modelled | NOT IMPLEMENTED | Two roster rows linked to the same `users` row (ADR-03); BQ-45 | Two programme cards under one login | P2 | 4 |

**ASCEND enrolment and progress**

| ID | Prog | Requirement (Doc B 2.C) | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| AE-01 | ASCEND | Cohort or version | None | NOT IMPLEMENTED | See PM-02 (F2-01, AS-06) | — | P0 | 4 |
| AE-02 | ASCEND | Participation in Phase 1, 2, 3 | Global phases; teacher-only current phase | NOT IMPLEMENTED | `enrolment_phases` (F2-01, AS-07); BQ-26 | Phase matrix shown on the cohort page | P1 | 4 |
| AE-03 | ASCEND | Webinar attendance and participation | Attendance keyed to `teacher_id` NOT NULL (`rtt.ts:141`) | NOT IMPLEMENTED | Enrolment-keyed attendance (RT-10, AS-07); BQ-26, BQ-27 | Webinar attendance per enrolment | P1 | 4 |
| AE-04 | ASCEND | Assignment submissions | Teach-back requires a teachers row (`teach-back.ts:58-60`) | NOT IMPLEMENTED | AS-10, AS-11 | Participant submits text, link or document | P1 | 5 |
| AE-05 | ASCEND | Assignment review status | None for non-teachers | NOT IMPLEMENTED | AS-12 | Status visible per attempt | P1 | 3 |
| AE-06 | ASCEND | Training attendance | As AE-03 | NOT IMPLEMENTED | AS-07 | Cancelled sessions excluded | P1 | 4 |
| AE-07 | ASCEND | Progress | Learner self-progress works without a teachers row; staff views and attendance need one (`lib/rtt/progress.ts:78-92,212-319`) | NOT IMPLEMENTED | `lib/programmes/progress.ts` (AS-09) | Counts reconcile under REPEATABLE READ | P1 | 5 |
| AE-08 | ASCEND | Completion status | None | NOT IMPLEMENTED | AR-01 | Completion is audited in the same transaction | P1 | 5 |
| AE-09 | ASCEND | Profile alongside engagement and progress | RTT analogue exists (`repo/teacher/[id]/page.tsx:93-136`) | NOT IMPLEMENTED | `/programmes` overview (AS-08) and admin participant detail (AS-06) | Own data only | P1 | 5 |
| AE-10 | ASCEND | ASCEND trainers facilitate (Doc B 2.A) | None | NOT IMPLEMENTED | `programme_staff` in ASCEND (RT-12) | ASCEND trainer sees only their cohorts | P1 | 4 |

**Administration and reporting**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| AR-01 | Both | Admins manage the new entities, with CSV | Registry handles flat entities; `validate` runs outside the transaction on create and CSV (`admin/data/[entity]/actions.ts:243` vs `:252`; `csv.ts:468` vs `:524`) | PARTIALLY IMPLEMENTED | Registry entities, with database triggers for hard rules; bespoke screens only for workflows (ADR-27; BQ-47) | Registry-wide tests auto-cover the new entities | P1 | 3 |
| AR-02 | Both | Reports by programme, cohort, phase, zone, district; filtered exports | `/rtt/progress` and `/progress/students` filter by place; entity exports are unfiltered | PARTIALLY IMPLEMENTED | Programme reports plus filtered, name-resolved CSV with BOM (AR-02) | Totals reconcile with raw SQL; export is audited | P2 | 5 |
| AR-03 | Both | Reliable audit for postings, assignments, consent, completion | After commit, fire-and-forget; CSV records counts only; approvals audit after their transaction | DEFECTIVE / INCONSISTENT | `recordAuditTx`, an `auditInTransaction` registry flag, and approvals switched for the new types (ADR-18 · F1-05, F1-08) | A forced audit failure rolls back the business row | P0 | 3 |
| AR-04 | Both | All new UI in en/hi/bo, plus glossary terms | Parity tests enforce keys | IMPLEMENTED BUT INCOMPLETE | Keys per task; human-reviewed Hindi consent text (AR-06) | Parity green; Hindi signed off | P1 | 3 |
| AR-05 | Both | Notifications for allocations and reviews | In-app notify; no scheduler | PARTIALLY IMPLEMENTED | Approvals notifications in MVP; allocation notices post-MVP | Participant notified on decision | P3 | 3 |

**Storage, consent and security**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| SC-01 | ASCEND | Consent privacy, retention and erasure | No deletion or retention path; DR backup is copy-only (`backup.sh:210-255`) | NOT IMPLEMENTED | Consent lifecycle, DR runbook, restore drill including storage (AS-05, QR-06); DPDP assessment (BQ-44) | Erased returns 410; runbook tested | P1 | 5 |
| SC-02 | Both | One field-level PII projection for staff rosters | Four different projections across the drafts | NOT IMPLEMENTED | Single projection table (E.5), implemented in `lib/programmes/visibility.ts` | Field-by-field projection test | P1 | 3 |
| SC-03 | Both | RLS posture for new tables and functions | RLS auto-enabled on all tables (`_post/always/001`), but new functions keep PUBLIC EXECUTE unless revoked | IMPLEMENTED BUT INCOMPLETE | REVOKE … FROM PUBLIC per function; catalog and governance assertion (ADR-24) | No public function grants EXECUTE to PUBLIC or anon | P1 | 3 |
| SC-04 | Both | Media access ends when access ends | Signed HLS segments live 30 min–6 h (`packages/shared/src/storage/playlist.ts:107-111`) | DEFECTIVE / INCONSISTENT (existing) | Accept as residual risk and document it; documents are proxied, never signed | Documented | P3 | 3 |
| SC-05 | Both | PDF reads authorised per object | `api/media/pdf/[id]/route.ts:36-52` checks only for a session | DEFECTIVE / INCONSISTENT (existing) | Never reused for documents. Optional fix DF-05 | Consent ids return 404 on this route | P2 | 3 |
| SC-06 | Both | New bucket backed up and restorable | Hard-coded bucket list; DB-only drill | NOT IMPLEMENTED | BUCKETS, backup.sh and health changed together (AS-02); drill covers storage (QR-06) | backup-sh and health tests green; drill passes | P1 | 3 |

**Data migration and compatibility**

| ID | Prog | Requirement | Current · evidence | Status | Gap → approach | Acceptance | Pri | Cat |
|---|---|---|---|---|---|---|---|---|
| DM-01 | Both | Backward-compatible, forward-only migrations protecting live data | Custom runner; one transaction; no down scripts; no upgrade test | IMPLEMENTED BUT INCOMPLETE | Expand-only, N-1 compatible; upgrade CI; guards (ADR-19 · P0-07, P0-08) | Upgrade and N-1 jobs green on every release | P0 | 3 |
| DM-02 | Both | Know the production schema before migrating | Inaccessible here | UNVERIFIED | Read-only `catalog-check`, run by IT (P0-06) | Output matches the expected manifest | P0 | 3 |
| DM-03 | Both | Seeds stay compatible with the new model | `seed_all` runs each deploy, but phases are inserted only on an empty DB | IMPLEMENTED BUT INCOMPLETE | Constant default keeps seed inserts valid; `purge_demo_data` updated (F2-02) | `seed-after-purge` green | P1 | 3 |
| DM-04 | Both | Keep `teachers.school_id` (pinned by governance tests) | `tests/governance/test_129_server_side_filters_everywhere.test.mjs:219`; `test_047_repo_schools.test.mjs:68` | IMPLEMENTED AND VERIFIED | Keep the column as the current posting | Pins stay green | — | 1 |
| DM-05 | Both | Enum changes isolated | ADD VALUE cannot be used in the same transaction | IMPLEMENTED BUT INCOMPLETE | `0044` holds only ADD VALUE; governance rule (P0-08) | Rule fails on a violating fixture | P0 | 3 |
| DM-06 | Both | Changes made by triggers keep the actor | A trigger cannot see the app user | NOT IMPLEMENTED | Transaction-local `app.actor_id` setting read by triggers (RT-02) | An "auto" posting records who made the change | P2 | 3 |

### C.3 Summary by category

93 rows in total:

| Category | Rows |
|---|---|
| 1 Fully supported | 4 |
| 2 Needs UI exposure | 3 |
| 3 Needs backend changes | 25 |
| 4 Needs schema changes | 40 |
| 5 Entirely new | 15 |
| 6 Needs clarification | 6 |

A single field existing never counts as "done". Example: `users.phone` exists, yet AP-01 is PARTIALLY IMPLEMENTED.

### C.4 Regression watch-list: existing features that break if the changes are made carelessly

1. **RTT attendance marking.** Keep the upsert target `(rtt_session_id, teacher_id)` (`lib/rtt/attendance.ts:339-340`). RTT readers inner-join subjects.
2. **RTT calendar.** Subject-less sessions show on the admin calendar through a LEFT JOIN (`rtt/online/synchronous/page.tsx:121-131`). Non-admins are protected by `eq(rttSubjects.active, true)` (`lib/rtt/scope.ts:104-106`). Add `programme_id = RTT` as hygiene.
3. **Phase lists** (`rtt/page.tsx:48`, `dashboard/page.tsx:759`, `repo/teachers/page.tsx:158`) and the admin FK pickers for `terms.phaseId` and `teachers.currentPhaseId`.
4. **The 48 behaviour tests** that insert teachers with a school, and the governance pins on `teachers.schoolId`.
5. **Login lock.** `auth.ts:151` locks the whole login when `teachers.active=false`. Extended carelessly, it would cut an indigenous trainer's duties (BQ-20).
6. **Approvals.** The 200-row list cap and the default role fan-out (`lib/approvals/index.ts:42-48,92,221`).
7. **Seeds and purge** (`seed.ts:53-58`; `purge_demo_data.ts`).
8. **WhatsApp sender resolution** (`api/webhooks/whatsapp/route.ts:722-741`). Member roles with a phone become resolvable.
9. **Nav records keyed by RoleName** (`config/nav.ts:40,300`). Adding `member` is a compile-time break.

---

## D. Supabase/Data Architecture Proposal

### D.1 Relevant existing tables: reuse, extend or new

| Conceptual entity | Decision | Table | Key design (constraints, FKs) | Backfill | Release |
|---|---|---|---|---|---|
| Authentication identity | reuse, no change | `auth.users` 1:1 `users` | No change. Hook unchanged | — | — |
| System permission | extend enum | `users.role` | `ADD VALUE IF NOT EXISTS 'member'`, alone in its migration; never used as a literal in numbered SQL | — | R1 |
| Effective permissions | computed | `actorStatus()` + `actorContext()`, cached per request | One query: users ⟕ teachers ⟕ mentors, plus live staff, session and enrolment rows. **Never in the JWT** | — | R1/R4 |
| Capability map | code | `packages/shared/src/auth/capabilities.ts` | Exhaustive map from responsibility to capabilities, mirrored by the trigger | — | R4 |
| RTT teacher (login optional) | reuse | `teachers` | `school_id` NOT NULL = current posting | — | — |
| Posting history | **new** | `teacher_postings` | `teacher_id` CASCADE; `school_id` RESTRICT; `start_year` (NULL = unknown) and `end_year` (NULL = current) smallint, CHECK 1950–2100 and end ≥ start; `source` (backfill / auto / transfer / admin); partial UNIQUE (teacher) WHERE end_year IS NULL; years-only overlap trigger; sync trigger on teachers | One open posting per teacher (`_post/018`, under lock, with self-check) | R3 |
| School type | extend | `schools.management` | varchar CHECK government/private, NULL (BQ-11) | Admins fill in | R3 |
| Grades taught | derived | `teacher_classes → classes.grade` at the current school | Read-time filter | — | R3 |
| State/UT | **new** + extend | `states`; `districts.state_id` | Nullable FK RESTRICT | Ladakh, after the catalog check | R5 |
| Programme | **new** | `programmes` | Fixed RTT id; `code` UNIQUE; `workflow` (rtt / tracking); RTT row protected | RTT row (R2); ASCEND row (R5) | R2/R5 |
| Cohort / version | **new** | `cohorts` | `(programme_id, code)` unique; label "ASCEND 0.1"; dates; status planned/running/closed; UNIQUE(id, programme_id) | Default `RTT-ALL` | R2 |
| Phase | extend | `phases` | `programme_id NOT NULL DEFAULT <RTT>` (FK added NOT VALID, then VALIDATE); UNIQUE(programme_id, sequence) replaces `phases_sequence_uq` (old name kept mapped in db-errors); global label unique **kept** (known constraint, see ADR-09) | Existing rows → RTT through the default | R2 |
| Programme membership | **new** | `programme_enrolments` | `cohort_id` composite FK with programme; `teacher_id` XOR `ascend_participant_id` (`num_nonnulls = 1`); status active/paused/withdrawn/completed/not_completed with `ended_on` rule; one open enrolment per programme per person; `source` | **RTT: every teacher (active → active, inactive → withdrawn) by R6 at the latest, plus enrol-on-insert** (BQ-02/03) | R2 |
| Phase participation | **new** | `enrolment_phases` | Status in_progress/completed/incomplete/exempt; UNIQUE(enrolment, phase) | — (RTT keeps `current_phase_id`) | R2 |
| Programme role | **new** | `programme_staff` | `user_id`; programme; cohort NULL = all; `staff_role` trainer/assistant_trainer/indigenous_trainer/training_observer/support; `engagement` staff/volunteer; `certification_id` required for indigenous_trainer (CHECK); valid_from/valid_to; revoke fields; never deleted | — (BQ-34) | R4 |
| Session responsibility | **new** | `session_staff` | Composite FK `(programme_staff_id, user_id)`; responsibility; soft remove; one live row per user per session | — | R4 |
| Certification (BD-4) | **new** | `certifications` | `user_id`; `teacher_id` required for indigenous_trainer; dates; `certified_by`; evidence file; revoke fields; one live per (user, kind); `has_active_certification()` with EXECUTE revoked from PUBLIC | — | R4 |
| Training session / webinar | extend | `rtt_sessions` (Drizzle alias `trainingSessions`) | programme (default RTT); cohort; phase; nullable subject with **shape CHECK** (RTT ⇒ subject; non-RTT ⇒ cohort, no subject); type adds in_person (after preflight); venue; status scheduled/held/cancelled; cancellation fields; `sequence` defined for non-RTT as order within cohort | Defaults only | R4 |
| Attendance | extend | `rtt_attendance` | `teacher_id` nullable + `enrolment_id`; exactly one of the two; partial UNIQUE(session, enrolment), upserted with `ON CONFLICT … WHERE enrolment_id IS NOT NULL`; optional minutes and note | — | R4 |
| Training observation | **new** | `training_observations` | References two `session_staff` rows (observer, observed); five fixed text fields; draft/submitted | — | R4 |
| Classroom observation | reuse | `observation_cycles` | No schema change; one shared observer-eligibility helper | — | R1 |
| Mentor allocation and meetings | extend | `mentor_pairings`, `mentor_meetings` | Optional `enrolment_id`; typed duration, mode, status, attendance; soft cancel; FK on recording after orphan clean-up; one active pairing later | Duration parsed from text; past meetings marked held | R7/R8 |
| ASCEND profile | **new** | `ascend_participants` | Optional partial-unique `user_id`; name and phone; `institution_kind` shape CHECK; school, zone, district and state FKs; designation; year CHECKs; language en/hi; piiAudited | CSV import | R5 |
| Designation | **new** | `designations` | Reference list, never read by authorization | 6 rows | R5 |
| Consent | **new** | `consent_documents` | `file_id` UNIQUE; status received/verified/rejected/superseded/withdrawn/erased; supersede chain; one current consent per participant | — | R5 |
| Document storage | reuse + new bucket | `files` (kind `attachment`) + bucket `documents` | Prefixes consent/, assignment/, certificate/; access only via `/api/documents` | — | R5 |
| Assignments | **new** | `assignments`, `assignment_submissions`, `assignment_submission_files` | Kinds assignment/reflection/evidence_of_practice/capstone; one row per attempt, immutable after draft; one open attempt; files only while draft | — | R6 |
| Review status | extend | `approvals` | Item-type CHECK gains `assignment_submission` | — | R6 |
| Completion | columns | `programme_enrolments.status` | Recorded by an admin action with in-transaction audit | — | R2/R7 |
| Person directory | deferred | — | Optional admin view later | — | later |

### D.2 Concept map: the eight distinctions the owner asked for

| Concept | Where it lives | Who writes it | Used for authorization? |
|---|---|---|---|
| Authentication identity | `auth.users` / `users` | Supabase, admins | Yes (session) |
| System permission | `users.role` (5 roles + `member`) | Admins | Yes (legacy surfaces) |
| Programme membership | `programme_enrolments` | Admins, imports | Yes (own participant views) |
| Programme-specific role | `programme_staff.staff_role` | Admins | Yes (scope COH/PROG) |
| Session responsibility | `session_staff.responsibility` | Admins | Yes (scope SESS) |
| Mentor / observer allocation | `mentor_pairings`; `observation_cycles.observer_id`; `session_staff` | Admins | Yes (existing, unchanged) |
| Professional designation | `designations` via `ascend_participants` | Admins, participant (BQ-32) | **Never**: governance test |
| Engagement (staff / volunteer) | `programme_staff.engagement` | Admins | **Never**: reporting only |
| Certification status | `certifications` | Admins | Only as the BD-4 precondition (DB-enforced) |

### D.3 Historical posting model (BD-2)

**Shape**
- `teacher_postings` stores one row per posting.
- The open posting (`end_year IS NULL`) always equals `teachers.school_id`. That invariant is checked after every release.

**Why keep `teachers.school_id`**
- About 15 query sites use it.
- Governance pins depend on it.
- 48 test files, the CSV, account approval and an N-1 image all write it.
- A sync trigger, AFTER INSERT/UPDATE OF `school_id`, turns any of those writes into history automatically. Explicit Transfer and Correct actions give admins full control.

**Years-only overlap rule**
- Two postings P and Q conflict when lo(P) < hi(Q) and lo(Q) < hi(P).
- hi = coalesce(end_year, 9999); lo = coalesce(start_year, end_year, 9999).
- A shared transfer year, such as 2023–2023 followed by 2023–present, is allowed.
- The rule is enforced by a trigger holding a per-teacher row lock. It does not need `btree_gist`.

**Zone and history**
- Zone is derived from the school. Snapshot columns are added only if BQ-07 or BQ-08 require them.
- Records that belong to the teacher (attendance, progress, cycles, pairings, enrolments) survive a transfer unchanged.
- Reports label the "Current school". Posting-at-the-time attribution waits for BQ-08.

**Backfill and attribution**
- The backfill gives each teacher one open posting with start year unknown, badged "years to be confirmed".
- Audit diffs can rebuild older history, but they are lossy (at most 200 diffs per CSV import).
- Trigger-made postings record the actor through a transaction-local `app.actor_id` setting.

### D.4 Multi-role model

**Shape**
- A login keeps exactly one system role.
- Newcomers get the inert `member` role (ADR-02).
- Every programme duty is a row:
  - `programme_staff`: a role within a programme or cohort;
  - `session_staff`: a duty within one session;
  - `programme_enrolments`: participation.

**How a request is authorised**
- `actorContext()` reads all live rows once per request.
- Capabilities come from `RESPONSIBILITY_CAPABILITIES`.
- List predicates default to DENY_ALL.

**Examples**
- An indigenous trainer is a `teacher` with an `indigenous_trainer` staff row backed by a live certification.
- A volunteer is any login with `engagement='volunteer'` plus the actual duty.
- Mentors stay a global role in v1 (ADR-25). That limits "a teacher who also mentors" (BQ-21).

**Lock-out semantics (BQ-20; recommended default)**
- An inactive `teachers` or `mentors` record denies only the teacher or mentor surfaces when the person still holds live staff or enrolment rows.
- The whole login is locked only when no live grants remain.
- Completion is recorded on the enrolment, not through `teachers.active`.

### D.5 Programme and enrolment model

- **Roster rows.** Enrolment points at a roster row: `teacher_id` for RTT, or `ascend_participant_id`. Teachers without a login, and ASCEND participants imported before they have an email, can therefore be enrolled.
- **"My enrolments"** resolves through the roster row's `user_id`.
- **RTT enrolment** is MVP-necessary, because RTT assignments, completion, the participation card and the participants list need it:
  - backfill by R6 at the latest;
  - enrol-on-teacher-insert, by app helper plus trigger;
  - the invariant check in QR-03.
- **Phases:**
  - RTT keeps `teachers.current_phase_id` as its phase source in v1.
  - ASCEND uses `enrolment_phases`.
- **Attribution rule for classroom records** (plans, classroom sessions, cycles, teach-backs, videos):
  - They are RTT by definition.
  - Cohort is attributed by the enrolment date window. This rule applies in reports and on the participation card (BQ-41).

### D.6 Migration and backfill sequence

- **Discipline (ADR-19):**
  - expand-only and N-1 compatible;
  - varchar + CHECK instead of new pgEnums;
  - each migration opens with `SET LOCAL lock_timeout='5s'` and closes with a self-check `DO` block;
  - released files are pinned by sha256;
  - a fresh backup before every schema release;
  - staging rehearsal on a restored dump;
  - the catalog check passes before and after.
- **Numbering** is assigned at merge.

| Release | Numbered migration | `_post` file | Backfill |
|---|---|---|---|
| R1 | `role_member` (ADD VALUE only) | — | — |
| R2 | `programme_spine` | — | RTT programme and cohort rows; RTT enrolments (once BQ-02/03 are answered, by R6 at the latest) |
| R3 | `teacher_postings` + `schools.management` | `_post/018` (lock, triggers, backfill, self-check) | One open posting per teacher |
| R4 | `training_delivery` | `_post/019` (BD-4 and consistency triggers on INSERT **and** UPDATE of sessions, staff and certifications) | Preflight of `rtt_sessions.type` values |
| R5 | `ascend_tracking` | `_post/020` (guarded `documents` bucket) | Designations, ASCEND phases, Ladakh state |
| R6 | `assignments` | `_post/021` (immutability triggers) | — |
| R7 | `mentoring_records` | — | Duration parsed from text; orphan recordings nulled with audit |
| R8 | `one_active_pairing` and drop `duration_min` (contract) | — | After a 48 h soak and clean-up |

**Rollback floors**
- **Images only.** `rollback.sh` swaps images; the database is never rolled back.
- **After R4's first non-RTT session:** images older than R4 must not run. Admins would see ASCEND sessions on the RTT calendar, and the old attendance loader cannot open non-RTT sessions.
- **After R5's ASCEND phases:** images older than R2 must not run.
- **After R8:** images older than R7 must not run.

### D.7 RLS implications (ADR-24)

- **Keep the current posture:**
  - RLS on with zero policies;
  - API grants revoked;
  - the app connects as owner;
  - authorization in application code.
- **Why not add policies:** per-programme RLS policies would only take effect if the app stopped connecting as owner. That is an architectural change with no requirement behind it.
- **New tables** automatically get RLS on and API grants revoked from `_post/always/001`.
- **New functions** (`has_active_certification` and the trigger functions) each need `REVOKE EXECUTE … FROM PUBLIC`. `ALTER DEFAULT PRIVILEGES` revokes only from anon/authenticated, not PUBLIC.
- **The `documents` bucket** has **no** storage policies; it is server-proxied only.
- **Enforcement:**
  - the catalog check asserts no public function grants EXECUTE to PUBLIC or anon;
  - the catalog check asserts `documents` has no policies;
  - the residual risk (owner connection) is documented.

### D.8 ER diagram (existing reused + new)

```mermaid
erDiagram
  users ||--o| teachers : "user_id optional"
  users ||--o| mentors : "user_id optional"
  users ||--o| ascend_participants : "user_id optional"
  states |o--o{ districts : "state_id NEW"
  districts ||--o{ zones : has
  zones ||--o{ schools : has
  schools ||--o{ teachers : "current posting"
  teachers ||--o{ teacher_postings : "history NEW"
  schools ||--o{ teacher_postings : "posted at"
  teachers ||--o{ teacher_classes : "class links"
  programmes ||--o{ cohorts : "runs NEW"
  programmes ||--o{ phases : "scopes"
  phases ||--o{ terms : "RTT content only"
  cohorts ||--o{ programme_enrolments : "enrols NEW"
  teachers |o--o{ programme_enrolments : "RTT participant"
  ascend_participants |o--o{ programme_enrolments : "ASCEND participant"
  programme_enrolments ||--o{ enrolment_phases : "phase status NEW"
  programmes ||--o{ rtt_sessions : "programme_id"
  cohorts |o--o{ rtt_sessions : "cohort_id"
  rtt_subjects |o--o{ rtt_sessions : "RTT only"
  rtt_sessions ||--o{ rtt_attendance : marks
  teachers |o--o{ rtt_attendance : "RTT key"
  programme_enrolments |o--o{ rtt_attendance : "non-RTT key"
  users ||--o{ certifications : "holds NEW"
  teachers ||--o{ certifications : "earned as teacher"
  users ||--o{ programme_staff : "serves as NEW"
  programmes ||--o{ programme_staff : "role in"
  certifications |o--o{ programme_staff : "required for indigenous"
  programme_staff ||--o{ session_staff : "duty NEW"
  rtt_sessions ||--o{ session_staff : staffed
  session_staff ||--o{ training_observations : "observer / observed NEW"
  mentors ||--o{ mentor_pairings : mentors
  teachers ||--o{ mentor_pairings : mentee
  mentor_pairings ||--o{ mentor_meetings : logs
  teachers ||--o{ observation_cycles : "classroom (unchanged)"
  designations |o--o{ ascend_participants : "designation NEW"
  ascend_participants ||--o{ consent_documents : "consents NEW"
  files ||--o| consent_documents : "stored form"
  cohorts ||--o{ assignments : "sets NEW"
  assignments ||--o{ assignment_submissions : attempts
  programme_enrolments ||--o{ assignment_submissions : submits
  assignment_submissions ||--o{ assignment_submission_files : evidence
  files ||--o| assignment_submission_files : "stored file"
  teacher_postings {
    uuid teacher_id FK
    uuid school_id FK
    smallint start_year "NULL unknown"
    smallint end_year "NULL current"
  }
  programme_enrolments {
    uuid cohort_id FK
    uuid teacher_id FK "XOR"
    uuid ascend_participant_id FK "XOR"
    varchar status
  }
  programme_staff {
    uuid user_id FK
    uuid programme_id FK
    uuid cohort_id FK "NULL all cohorts"
    varchar staff_role
    varchar engagement "staff or volunteer"
    uuid certification_id FK
  }
  session_staff {
    uuid rtt_session_id FK
    uuid programme_staff_id FK
    varchar responsibility
  }
  ascend_participants {
    varchar institution_kind "school institution na"
    smallint role_joined_year
    smallint expected_retirement_year
    varchar preferred_training_language "en hi"
  }
```

---

## E. Frontend and Backend Integration Blueprint

### E.1 Target architecture

```mermaid
flowchart TD
  UI["Pages (redesign shells): /dashboard /rtt /attendance /training NEW /programmes NEW /approvals /repo /admin/**"] --> CADDY[Caddy]
  CADDY --> PROXY["proxy.ts: JWT claims; /admin,/progress admin-only; /training,/programmes loggedIn; legacy prefixes limited to the 5 legacy roles; must-change redirect"]
  HOOK["Supabase Auth + hook (unchanged: one user_role claim)"] -.-> PROXY
  PROXY --> RSC["Server components + server actions"]
  PROXY --> API["Route handlers incl. NEW /api/documents (upload, read)"]
  RSC --> AUTH["auth(): getClaims → actorStatus(id) for EVERY role, cached per request"]
  API --> AUTH
  AUTH --> CTX["actorContext(): live programme_staff, session_staff, enrolments"]
  CTX --> GUARD["requireRole (system) + requireCapability(cap, scope); list predicates default DENY_ALL; notFound on miss"]
  GUARD --> LIB["lib/programmes, lib/teachers/postings, lib/assignments, lib/consent, lib/approvals (+scopeWhere), admin registry"]
  LIB -->|owner connection, app-layer authz| PG[("Postgres: CHECKs, composite FKs, partial uniques, _post triggers")]
  LIB -->|recordAuditTx in same transaction| AUD[(audit_log)]
  LIB -->|service role, proxied| ST[("Storage: documents NEW + 5 existing buckets")]
  MIG["migrate one-shot: numbered (1 tx) → _post → always"] --> PG
```

### E.2 Screen and route inventory (new or changed)

| Route | Purpose | Proxy | Guard / capability | Data function | Task |
|---|---|---|---|---|---|
| `/repo/teacher/[id]` (changed) | Postings card; participation card; school type; grades | loggedIn (legacy roles) | `mayOpenTeacher` | `postingHistory`, participation | RT-06, AR-03 |
| `/admin/teachers/[id]/postings` (new) | Transfer, correct, add earlier posting | admin | `requireRole` admins | `transferTeacher`, `correctCurrentSchool` | RT-04 |
| `/admin/data/teacher-postings` (new entity) | Bulk history | admin | registry roles | registry | RT-05 |
| `/admin/programmes` (new) | Programmes, cohorts, enrolments overview | admin | admins | `lib/programmes/enrolment` | F2-03, AS-06 |
| `/admin/programmes/sessions[/id]` (new) | Sessions and staffing panel | admin | admins | session and staff entities | RT-16 |
| `/admin/programmes/certifications` (new) | Record and revoke | admin | admins | revoke cascade | RT-15 |
| `/admin/programmes/consent` (new) | Verify, reject, erase | admin | admins; erase super_admin only | `lib/consent` | AS-05 |
| `/admin/programmes/participants/[id]` (new) | ASCEND profile, enrolment, consent, login link | admin | admins | compare-and-set link | AS-06 |
| `/admin/programmes/reports` (new) | Cohort, phase, attendance, completion; filtered CSV | admin | admins | `lib/programmes/progress` | AR-02 |
| `/attendance/[rttSessionId]` (changed) | Trainers mark attendance; enrolment roster | loggedIn | `canMarkAttendance` | `markAttendance` | RT-17, AS-07 |
| `/training`, `/training/sessions[/id]` (new) | Staff workspace | loggedIn | live staff rows | `staffedSessionsWhere` | RT-18 |
| `/training/sessions/[id]/observe/[staffId]` (new) | Training observation form | loggedIn | staffed observer only | `lib/training/observations` | RT-20 |
| `/programmes[/assignments,/profile]` (new) | Participant overview, assignments, consent upload | loggedIn | own enrolment | `lib/programmes/visibility` | AS-08, AS-11 |
| `/approvals?type=assignment_submission` (changed) | Review queue | loggedIn | `scopeWhere` + `canDecide` | approvals handler | AS-12, AS-13 |
| `/api/documents` POST, `/api/documents/[id]` GET (new) | Upload and authorised read | loggedIn | owner resolver; awaited audit | `lib/documents` | AS-03 |
| `/rtt/online/synchronous` (changed) | Staffed trainer names; `programme_id = RTT` filter | loggedIn | rttScope | — | RT-11, RT-20 |
| `/teaching/*`, `/repo/sessions`, `/repo/outlines` (changed) | Draft-privacy fix | loggedIn | per BQ-31 | `lib/teaching/visibility` | DF-01 |

Every new route gets a row in the executed proxy and API role matrix (F1-07).

### E.3 Component reuse and new shared components

**Reuse**
- Registry `row-form` and CSV import.
- `MobileEntityCardList`.
- `SubmitButton` and one `ActionForm`, standardised on the teaching variant.
- `PdfViewer`, for consent display through the new route.
- `RefreshWhileProcessing`.
- The redesign's `WorkspaceTabs`, `StatusChip`, `PageHeader`, `EmptyState` and `StatStrip`.

**New**
- Year select (registry field kind `year`).
- Posting timeline.
- Staffing picker with a certification badge.
- Roster table, using the projection from E.5.
- Document uploader with size and type pre-checks.
- Attempt history.
- Phase matrix.

### E.4 Navigation (built on the redesign; ADR-22)

**Composition**
- `navFor(role, ctx)` = base nav for the system role, plus **Training** (when there are live staff rows) and **My programme** (when there are non-RTT enrolments). Both are inserted before More.
- A person with no grants gets **byte-identical** navigation to today.
- The redesign's "Programmes" destination (observation and mentorship) is renamed **"Observation & mentoring"** (BQ-48). "Programmes" becomes the admin programme destination.

**Per actor**

| Actor | Navigation |
|---|---|
| Super admin | Home, Approvals, Schools & classes, People & accounts (with an ASCEND participants tab), **Programmes** (RTT hub, cohorts and enrolments, sessions and staffing, attendance, certifications, consent, reports, student progress), Observation & mentoring, Management, More |
| Programme admin | Today's menu, plus a Programmes section (no erasure) |
| Teacher | Unchanged |
| Teacher with an indigenous-trainer role | Teacher menu plus **Training** |
| `member` trainer, assistant, observer or volunteer | Home, Training, Inbox, More |
| ASCEND participant | Home, My programme, Inbox, More |
| Member with no grants | Home (empty state), Inbox, Settings |

Mobile tabs mirror the desktop menu, with overflow going to More.

### E.5 Single PII projection for staff (implemented once, tested field by field)

| Field | Trainer (COH) | Assistant (SESS) | Training observer (SESS) | Volunteer (support) |
|---|---|---|---|---|
| Name (both scripts) | ✓ | ✓ | ✓ | — |
| Institution / school | ✓ | ✓ | — | — |
| Zone / district | ✓ | ✓ | — | — |
| Designation (ASCEND) | ✓ | ✓ | — | — |
| Training language | ✓ | ✓ | — | — |
| Phone / email | — (BQ-15) | — | — | — |
| Retirement year, joining year | — | — | — | — |
| Consent | status flag only | — | — | — |
| Consent file | — | — | — | — |

**Scope codes:** COH = the actor's cohorts; SESS = sessions the actor is staffed on.

### E.6 Backend and service changes

**Authorization**
- `auth.ts`: `actorStatus` replaces `currentRole` and `teacherRecordLocked`.
- New `lib/programmes/responsibility.ts` and `requireCapability` in `lib/guards.tsx` and `lib/api-guards.ts`.
- Allow-lists in `lib/rtt/scope.ts`, `lib/teaching/visibility.ts`, `api/quickfind` and the `/repo` pages.

**Audit:** `recordAuditTx` in `lib/audit.ts`, plus the registry flag `auditInTransaction` (F1-08).

**Domain libraries (new)**
- `lib/teachers/postings.ts`.
- `lib/programmes/{ids,enrolment,progress,completion,visibility}.ts`.
- `lib/training/observations.ts`.
- `lib/documents`, `lib/consent`, `lib/assignments`.

**Approvals**
- New handler for `assignment_submission`.
- New `scopeWhere` hook, applied in SQL before the 200-row limit.
- Explicit `approverUserIds`.
- Nav badge counted through `scopeWhere`.

**Registry**
- New entities.
- Field kind `year`.
- DB-error mappings for the new constraint names.

**Existing paths that change**
- Account approval links the existing roster row instead of duplicating it, and keeps the phone (DF-04).
- WhatsApp sender resolution: member roles resolve, but have no contexts.
- WhatsApp `MM-` captions refuse cancelled meetings.

### E.7 Validation

Rules live in three places, so every writer is covered:
- **zod** in registry entities and actions: years, shapes, en/hi, phone E.164.
- **AdminEntity.validate**: friendly messages for the user.
- **Database CHECKs and triggers**: the hard rules. These are BD-4, posting overlap, session consistency, attendance cohort and submission immutability, which grid create and CSV paths would otherwise bypass.

### E.8 Authorization and permissions

**How a grant is evaluated, in order**
1. System role, re-read from the database on every request.
2. Live `programme_staff` row (valid dates, not revoked; for indigenous trainers, a live certification).
3. Live `session_staff` row.
4. Active enrolment.

Designation and engagement never decide access.

**Hard rules**
- No self-review.
- Only the staffed observer can author a training observation.
- Revocation takes effect on the next request.
- No `role !== 'teacher'` staff checks anywhere (governance test).

| Persona (grant) | Records and people | Delivery |
|---|---|---|
| Super admin | RW all, including consent erasure | All |
| Programme admin | RW all, non-admin roles | All |
| Teacher (RTT) | Own records and postings (read) | Own attendance (read); own assignment attempts; own teaching records |
| Indigenous trainer | As teacher, plus cohort roster (projection) | Mark attendance for staffed sessions; review cohort submissions (BQ-17), never her own |
| Trainer (`member` + row) | Cohort roster (projection) | Staffed sessions: status, attendance; reviews (BQ-17) |
| Assistant trainer | Session roster | Read; marking per BQ-16 |
| Training observer | Session names | Writes own observations only |
| Volunteer | Per duty | Per duty (support = read-only schedule) |
| Classroom observer, mentor | **Unchanged** (current over-breadth flagged: BQ-31) | Unchanged |
| ASCEND participant | Own profile; consent upload | Own sessions, attendance, attempts, progress, completion |
| Member with no grants | Settings only | — |

### E.9 End-to-end workflows (summary)

Full detail was produced in the integration stage. Each workflow is listed with its key elements.

**A. Teacher transfer**
- **Actors:** an admin; the teacher, who reads.
- **Screens:** `/admin/teachers/[id]/postings`; the profile.
- **Operation:** `transferTeacher` runs in one transaction:
  1. lock the teacher row;
  2. close the open posting at the leaving year;
  3. open the new posting;
  4. update `teachers.school_id` (the trigger sees it is consistent);
  5. optionally delete old-school class links;
  6. write `recordAuditTx('teacher.posting.transferred')`.
- **Validation:** years-only overlap; destination differs from the current school.
- **Edge cases:**
  - a grid or CSV edit creates an "auto" posting;
  - two moves in one year;
  - unknown start year;
  - reinstatement;
  - a concurrent edit serialised by the row lock;
  - school delete refused by RESTRICT.

**B. Teacher becomes indigenous trainer**
- **Actor:** an admin.
- **Steps:**
  1. Record the certification. Its `user_id` must equal `teachers.user_id`.
  2. Assign the `indigenous_trainer` staff row. The CHECK and trigger require a live certification.
  3. Staff her on sessions as `trainer`.
- **What she sees:** her teacher pages stay. On her next request, Training appears.
- **Revocation** runs in one transaction: it revokes dependent staff rows and removes *future* session duties.
- **Edge cases:**
  - certification expires before a session (the trigger refuses the staffing);
  - CSV bypass (the database refuses it);
  - she is a mentee in the cohort she trains (no self-review or self-marking).

**C. Trainer and assistant allocation, attendance and observation**
- **Staffing:** an admin staffs a session. The trigger checks programme, cohort, live dates, compatible duty, certification, active user and that the session is not cancelled.
- **Attendance:** a trainer marks through `canMarkAttendance`, within the edit window.
- **Observation:** the observer drafts, then submits. The record is immutable after submission.
- **Edge cases:**
  - a trainer revoked mid-cohort is denied on the next request;
  - two staff mark at once (last write wins per row, stamped);
  - an observer is not staffed on the session (refused).

**D. ASCEND onboarding and consent**
- **Steps:**
  1. Create cohort "ASCEND 0.1".
  2. Import participants (designation, school, zone and state resolved; duplicates reported).
  3. Create or link a `member` login (an existing login is reused for a headmaster who is also an RTT teacher).
  4. Enrol.
  5. Consent upload through `/api/documents`. Checks: 9 MiB cap, magic-byte sniff, sha256. The files row, the consent row and the audit row are written in one transaction.
  6. Admin verifies.
- **Reads:** owner-resolved, with an awaited audit.
- **Edge cases:**
  - no email (profile only; paper consent uploaded by an admin);
  - outside Ladakh (state required);
  - HTML renamed to .pdf returns 422;
  - erasure returns 410 and follows the DR runbook.

**E. ASCEND progression**
- **Setup:** ASCEND Phase 1–3; sessions as link-only webinars and in-person events (BD-3); enrolment-keyed attendance; admin-recorded `enrolment_phases`.
- **Assignments:**
  - submit a draft attempt;
  - one pending approval per attempt;
  - "changes requested" freezes attempt N and opens N+1.
- **Progress:** indicators from `lib/programmes/progress.ts`.
- **Completion:** recorded by an admin with an audit in the transaction. Incomplete indicators produce a warning, not a block (BQ-25).
- **Edge cases:**
  - withdrawn participants are excluded from denominators;
  - a double submit from two tabs gives one pending attempt;
  - a trainer of another cohort cannot decide.

---

## F. Architecture Decision Record

Each ADR lists its recommendation and the business approval it needs, where it needs one. Recommendations are **proposals, not confirmed business decisions**.

| ADR | Problem | Options compared | Recommended | Reason / evidence | Migration · risk · complexity | Business approval |
|---|---|---|---|---|---|---|
| 01 | Programme architecture | A: extend RTT entities. B: shared spine. C: separate ASCEND module | **B**, plus one session table and one attendance table | A breaks `teachers.school_id NOT NULL` and RTT privacy. C duplicates every RTT requirement | Additive · low–med · med | BD-3 given; BQ-03 |
| 02 | Base role for BD-1 newcomers | (a) enum value per persona; (b) one inert `member` plus rows; (c) map onto existing roles | **(b)** | (a) still single-role, 7 ALTERs. (c) over-grants (`scope.ts:105`). auth fails closed on unknown roles | ADD VALUE alone · low after ADR-08 · med | BQ-01, BQ-33 |
| 03 | Person model | people table; users + roster rows; teachers for all | **users + roster rows** | A people table re-keys 19+ FKs; login-less teachers are valid | None · low · low | BQ-22, BQ-45 |
| 04 | Enrolment key | user_id; roster row XOR; person_id | **teacher_id XOR ascend_participant_id** | Login-less participants must be enrollable | Expand-only · low · low | BQ-02/03 (MVP-blocking) |
| 05 | Programme role vs session duty | one table; parent + child; columns on sessions | **programme_staff + session_staff** | The owner's distinction; provable subset via composite FK; volunteer = engagement | New tables · low · med | BQ-13, BQ-14 |
| 06 | BD-4 certification | app only; DB only; both | **Both: CHECK + triggers on INSERT and UPDATE of staff, sessions and certifications** | Grid create and CSV validate outside the transaction | Triggers, EXECUTE revoked · low · med | BQ-18 |
| 07 | Where authorization is evaluated | JWT; per-request DB read; materialised grants | **Per-request DB read, cached** | Immediate revocation; JWT stale up to 3600 s | Code only · med (pool load; needs PR #23) · med | BQ-20 |
| 08 | "Not a teacher = staff" | allow-lists now; capability rewrite | **Allow-lists before `member` is assignable** | Deny-by-default; no change for the 5 roles | None · low · low–med | BQ-31 (narrowing existing breadth) |
| 09 | Phases per programme | constant-default NOT NULL; nullable then contract; separate table | **Constant default; per-programme sequence; global label kept** | Seed and N-1 inserts stay valid; CSV lookup unambiguous. Known constraint: labels globally unique | FK NOT VALID then VALIDATE · low · low | BQ-04 |
| 10 | Posting history | postings + triggers (keep school_id); app-only; postings authoritative | **Postings + sync and overlap triggers** | Every writer keeps history; pins preserved | `_post/018` · low · med | BQ-05, 06, 07, 12 |
| 11 | Continuity across transfers | none; union of places; records-based plus class filter | **Records-based; current-school class filter; content continuity gated** | Records are keyed by teacher; only views need changing | Code · low · low–med | BQ-08, BQ-09 |
| 12 | Sessions and attendance | extend; parallel tables; parent/child | **Extend `rtt_sessions`/`rtt_attendance` with shape CHECK** | One FK target for staff, observations and assignments. RTT path unchanged | DROP NOT NULL + additive · low–med · med | BQ-16, 26, 27 |
| 13 | Observing training | reuse cycles; new table; forms engine | **`training_observations` over two session_staff rows** | Provable authorship; classroom cycles untouched | New table · low · low–med | BQ-19 |
| 14 | Assignments and review | new tables + approvals type; own queue; quizzes/forms | **New tables + approvals item type with `scopeWhere`** | Reuses compare-and-set, one pending per item, notifications | CHECK widen · med · med | BQ-17, BQ-35 |
| 15 | Completion | admin-recorded + indicators; rules engine; approval item | **Admin-recorded, with indicators** | Criteria undefined | Columns · low · low | BQ-25, BQ-26 |
| 16 | Consent and documents | new private bucket + routes; reuse pdfs; signed URLs | **`documents` bucket, `/api/documents`, `consent_documents`** | The PDF route checks only a session; signed URLs can be shared | Guarded `_post` · low · low–med | BQ-24, BQ-44 |
| 17 | ASCEND profile | in teachers; new table | **`ascend_participants` + designations + states** | No school for "na"; keeps RTT clean | New tables · low · med | BQ-23, BQ-32, BQ-42, BQ-43 |
| 18 | Audit for compliance writes | keep; `recordAuditTx`; DB triggers | **`recordAuditTx` + registry `auditInTransaction` flag + approvals switch** | Today's after-commit audit can be lost | Code · low · low | Confirm list of compliance actions |
| 19 | Migration discipline | expand-only N-1; big-bang; expand+contract together | **Expand-only, rollback floors, upgrade CI** | Forward-only DB; image-only rollback | — · low · med | BQ-30 |
| 20 | Release sequencing | features now; harden first; freeze redesign | **Harden first (P0), then R1–R8** | Deploy target ambiguous; no rehearsal path | — | BQ-30, BQ-46 |
| 21 | Mentoring records | extend in place; new table | **Extend in place; soft cancel** | Protects video links and WhatsApp `MM-` path | Backfill · low · low–med | BQ-28 |
| 22 | Multi-role navigation | role switcher; merged nav | **Merged `navFor(role, ctx)`** | No extra state; unchanged for no-grant users | Lands on redesign · low · low–med | BQ-01, BQ-48 |
| 23 | Testing | — | **Executed proxy/API matrices; raw-SQL rule tests; upgrade tier; governance rules** | No role matrix or upgrade test exists today | — · — · med | — |
| 24 | RLS posture | keep owner + app authz; adopt policies | **Keep; REVOKE FROM PUBLIC on new functions; catalog assertions** | Policies would need a non-owner connection; no requirement | Small · low · low | — |
| 25 | Mentor as global role | keep global; make it a programme role | **Keep global in v1** (upgrade path: `programme_staff` role `mentor`) | No requirement yet needs teacher + mentor | — · low · low | BQ-21 |
| 26 | Designation vs role vs certification | merge; keep separate | **Separate; designation and engagement never read by authorization** | Owner constraint | Governance test · low · low | BQ-23 |
| 27 | Admin UI approach | registry-first; bespoke screens | **Registry-first, bespoke only for workflows** | Saves 5–10 ed; registry-wide tests | — · low · low | BQ-47 |
| 28 | Geography beyond Ladakh | shared districts/zones; separate | **Shared, with State/UT; RTT pickers filtered to partner geography** | Avoids duplicate geography; a test asserts RTT pages are unchanged | Small · low · low | BQ-23, BQ-42 |

---

## G. Phased Development Roadmap

### G.1 Phases

| Phase (releases) | Objective | User-facing outcome | Key dependencies | Effort (ed) | Confidence | Rollback |
|---|---|---|---|---|---|---|
| **0 Readiness** | Safe baseline. R-1 answered; real staging; PR #23, then #24–27; tag and branch protection; catalog check; upgrade CI; migration guards; redesign released; decision log | None (safer releases) | IT/DevOps; owner decisions | 9.5–19 + 3–6.5 IT days | Medium | n/a |
| **1A R1** | Least privilege, `member` value, `actorStatus`, `recordAuditTx`, registry audit flag, defect fixes DF-01..04 | Revocation works for everyone; drafts behave as the copy says; tray and orphan fixes | P0 | 12–20 | High | Images |
| **1B R2** | Programme spine; `member` assignable; bulk login creation | Admins create programmes, cohorts and member logins | R1 live | 7.5–12 | High | Images |
| **2A R3** | Posting history | Transfers keep history (Nyoma → Leh) | R2 (numbering only) | 9–13 | Med-high | Images |
| **2B R4** | Training delivery and BD-4 | Certified indigenous trainers; trainers mark attendance; observers give feedback | R2; BQ-22 | 19–30 | Medium | Floor: no image older than R4 once a non-RTT session exists |
| **3A R5** | ASCEND v1 and consent | ASCEND roster, profiles, consent, attendance, participant view | R4 | 15–23.5 | Medium | Floor: no image older than R2 |
| **3B R6** | Assignments (both programmes) | Submissions with review status | R5; RTT enrolments | 6–9 | Medium | Images |
| **4 R7** | Completion, reports, participation card, mentoring records | Completion recorded; programme reports; richer mentoring logs | R6 | 9.5–14 | Med-high | Images |
| **5 QA (all)** | Staging rehearsals, smoke, invariants, UAT for Workflows A–E, restore drill including storage | Signed-off releases | Each release | 9.25–17.5 | Medium | — |

**MVP total:** about **97–158 engineer-days**, plus 3–6.5 IT days.

**Elapsed time:**
- One engineer: about 19–32 weeks.
- Two engineers in two tracks (schema, security and lib; UI after the redesign): about 13–21 weeks.
- First usable RTT delivery (R4): about 6–10 weeks with two engineers.
- ASCEND (R5): about 8–13 weeks with two engineers.

**Assumptions:**
- Production volumes are small (hundreds to about 2,000 teachers). Unverified; P0-06 measures this.
- No production drift.
- Business answers arrive before each release freezes.
- Registry-first admin screens.

### G.2 Task table (each task sized for one Claude Code session plus review)

Effort is in engineer-days.

**Priority labels:**
- **Blocker**: Phase 0 gate.
- **MVP**: required for Document B.
- **Gated**: needs a yes to its business question.
- **Later**: after MVP.

| Task | Phase | Task | Existing files / modules | DB impact | Req IDs | Depends on | Pri | Effort | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|---|
| P0-01 | 0 | Resolve DevOps R-1: Jenkins "GML-Staging" trigger, host, domain, rollback owner | `README-deploy.md`, `docs/handover/IT-HANDOVER.md` | none | DM-01 | IT | Blocker | 0.5–2 (IT) | Signed statement of what a merge to main deploys |
| P0-02 | 0 | Real staging (own Supabase, host, domain, GitHub env); move QA off production | `deploy.yml` | staging only | DM-01 | P0-01 | Blocker | 2–4 (IT) | A release deploys to staging and passes migrate, health, seed, verify-auth and smoke |
| P0-03 | 0 | Rebase and merge PR #23 | `packages/db/src/client.ts`, `scripts/deploy.sh` | none | IA-03 (pool) | — | Blocker | 0.5–1 | CI green; staging within 15 pooler slots |
| P0-04 | 0 | Merge #24, rebase #25, merge #26, #27; close #2 | `tests/behaviour/*` | none | — | — | Blocker | 0.5–1.5 | Behaviour suite green twice in a row |
| P0-05 | 0 | Tag fcf6535 `v1.0.0` (plain tag); branch protection; CODEOWNERS | `.github/CODEOWNERS` | none | DM-01 | P0-01 | Blocker | 0.25–0.5 | Required checks enforced |
| P0-06 | 0 | `scripts/catalog-check.mjs`. Read-only; counts and labels only. Covers ledgers, enums, constraints, RLS, grants, policies, buckets, PG version, volumes, session types, meeting durations, orphans, duplicate pairings, district and phase labels | `scripts/`, `tests/scripts/` | reads | DM-02 | P0-05 | Blocker | 1–2 (+0.5 IT) | Provably read-only; production output stored and matched |
| P0-07 | 0 | CI `upgrade` job and `tests/upgrade/`: baseline → populated fixture → HEAD twice → invariants → N-1 subset; align CI PG major | `.github/workflows/test.yml`, `package.json` | none | DM-01 | P0-05, P0-06 | Blocker | 2–4 | A broken fixture fails it |
| P0-08 | 0 | Governance for migrations: ADD VALUE alone; no `member` literal; sha256 pins; `lock_timeout`; no new pgEnum; ledger report in `migrate.ts` | `packages/db/scripts/migrate.ts`, `tests/governance` | none | DM-01, DM-05 | — | Blocker | 1–2 | Each rule fails on a violating fixture |
| P0-09 | 0 | Land the redesign: commit, push, rename "Programmes" → "Observation & mentoring", review, release on its own tag | `config/nav.ts`, shells, dashboard, settings, help | none | PM-07 | P0-01..04 | Blocker for UI | 3–6 | Live; diff touches no lib, db, proxy or api file |
| P0-10 | 0 | Release runbook: mandatory pre-release backup, CSV freeze, rollback floors, checklist | `README-deploy.md`, `docs/operations.md` | none | DM-01 | P0-01 | Blocker | 0.5–1 | IT reviewed |
| P0-11 | 0 | Decision log of answers or accepted defaults for the 13 MVP-blocking BQs | `specs/172-*` | none | all | owner | Blocker | 0.5–1 | Every MVP task's BQ resolved |
| F1-01 | 1A | Allow-lists: `STAFF_ROLES` in `rttScope`, `WIDE_REPO_ROLES` in `repoScope`, upload titles | `lib/rtt/scope.ts`, `lib/teaching/visibility.ts`, `uploads/context.ts` | none | IA-04 | P0-03 | MVP | 1–1.5 | Sentinel role denied everywhere; existing tests green |
| F1-02 | 1A | Remove the `role ?? "teacher"` fallbacks (layout, dashboard, repo pages, settings, BottomTabs, nav) plus governance test | listed files | none | IA-04 | P0-09 | MVP | 1–1.5 | A member never renders teacher UI |
| F1-03 | 1A | Allow-lists on `/api/quickfind` and `/repo`; proxy roles on legacy prefixes (incl. `/gate` decision); shared observer-eligibility helper | `api/quickfind`, `proxy.ts`, `observation-cycles.ts` | none | IA-04 | F1-01 | MVP | 1–1.5 | Member gets empty results and `/forbidden` |
| F1-04 | 1A | `actorStatus` for every role; `mentorIdFor` filters active; lock-out semantics per BQ-20 | `auth.ts`, `lib/visibility.ts` | reads | IA-03 | P0-03 | MVP | 1.5–2.5 | Deactivated mentor, observer or member refused on next request |
| F1-05 | 1A | `recordAuditTx` (throws, same masking) | `lib/audit.ts`, `docs/audit-actions.md` | none | AR-03 | — | MVP | 0.5–1 | Forced audit failure rolls back the row |
| F1-08 | 1A | Registry flag `auditInTransaction` (grid and per-row CSV inserts audited in the transaction, with ids); approvals switched for new types; governance test | `admin/data/[entity]/actions.ts`, `csv.ts`, `lib/approvals/index.ts` | none | AR-03 | F1-05 | MVP | 1–2 | Flagged entities never reach `withAudit` |
| F1-06 | 1A | Migration: ADD VALUE `member`; `ROLES`; member nav entries (`config/nav.ts:40,300` and redesign records); nav-counts branch; en/hi/bo labels | `enums.ts`, `roles.ts`, `config/nav.ts`, `lib/nav-counts.ts` | enum value | IA-02 | F1-01..03 | MVP | 1.5–2.5 | Snapshot, upgrade and N-1 green; member sees Home, Inbox, Settings |
| F1-07 | 1A | Executed proxy role × route matrix (6 roles + sentinel, incl. future prefixes and the WhatsApp member case); API 401/403 matrix | `tests/behaviour` | none | IA-04 | F1-03, F1-06 | MVP | 1.5–2.5 | Removing any allow-list entry fails a test |
| DF-01 | 1A | Draft privacy: decide (BQ-31), then fix copy or queries | `teaching.json:228`, `lib/teaching/visibility.ts:97-98`, `repo/*` | none | TR-08 | BQ-31 | MVP | 0.5–1 | Behaviour matches copy |
| DF-02 | 1A | Upload tray reflects server status (ready/failed) | `components/video/UploadProgress.tsx` | none | TR-10 | — | MVP | 0.5–1 | Tray reaches a final state |
| DF-03 | 1A | Session delete guard plus warning for attached videos | `admin/entities/sessions.ts`, `delete-effects.ts` | none | TR-10 | — | MVP | 0.5–1 | Delete with videos refused or warned |
| DF-04 | 1A | Account approval links the existing roster row and keeps the phone | `lib/approvals/account-requests.ts:332-349` | none | IA-06, AP-01 | — | MVP | 0.5–1 | No duplicate teacher row; phone kept |
| F2-01 | 1B | Migration: programmes, cohorts (`RTT-ALL`), `phases.programme_id`, per-programme sequence, enrolments (teacher half), `enrolment_phases` | `schema/programmes.ts` (new), `rtt.ts` | 4 tables + alter | PM-01..04, AE-01, AE-02 | R1 live | MVP | 2–3 | `_rtt-world` inserts unchanged; fingerprints unchanged |
| F2-02 | 1B | RTT phase filters (3 pages + FK pickers); terms and current phase must be RTT; purge order | listed pages, `purge_demo_data.ts` | none | PM-03, DM-03 | F2-01 | MVP | 1–1.5 | Non-RTT phase does not change RTT pages |
| F2-03 | 1B | Registry entities: programmes, cohorts, enrolments, enrolment-phases | `admin/registry.ts`, i18n | none | PM-05, AR-01 | F2-01 | MVP | 1.5–2.5 | Registry and parity tests green |
| F2-04 | 1B | `lib/programmes` ids and enrolment; `member` assignable; member dashboard empty state | `admin/users/*`, dashboard | none | IA-02 | F2-01, F1-06 | MVP | 1.5–2 | Admin creates member login; status change audited in transaction |
| F2-05 | 1B | **RTT enrolment backfill plus enrol-on-teacher-insert (helper + trigger)**, idempotent | migration, `account-requests.ts` | backfill | PM-04, TP-05 | F2-01 + BQ-02/03 | **MVP (by R6)** | 1–2 | One open RTT enrolment per active teacher; re-run inserts nothing |
| F2-06 | 1B | Ledger-prefix check enforcing | `migrate.ts` | none | DM-01 | P0-08 | MVP | 0.25–0.5 | Foreign ledger row aborts before DDL |
| F2-07 | 1B | Bulk login creation from selected roster rows (must-change, compare-and-set link, audited) plus credential runbook | `admin/users/*` | none | IA-06 | F2-04; BQ-39 | MVP | 1–2 | N logins created and linked |
| RT-01 | 2A | Migration: `teacher_postings`, `schools.management` | `schema/geography.ts` | table + column | PH-01, PH-02, TP-07 | R2 | MVP | 1 | Snapshot green |
| RT-02 | 2A | `_post/018`: lock, overlap and sync triggers (IST year, `app.actor_id`), backfill, self-check; REVOKE FROM PUBLIC | `_post/always/002`, `admin/db-errors.ts` | triggers + backfill | PH-01, PH-06, DM-06 | RT-01 | MVP | 2–3 | Case table passes; concurrent writes: one wins |
| RT-03 | 2A | `lib/teachers/postings.ts` (conflict, year options, history, transfer, correct) | new | none | PH-03 | RT-02 | MVP | 1.5–2 | Pure function agrees with the trigger |
| RT-04 | 2A | Postings page and actions with `recordAuditTx`; optional removal of old class links | new, i18n | none | PH-03, PH-05 | RT-03, F1-05 | MVP | 1.5–2.5 | Nyoma → Leh acceptance passes |
| RT-05 | 2A | `teacher-postings` entity: year field kind, open-posting guard, CSV; phone normalisation | `admin/types.ts`, `row-form.tsx` | none | PH-07, TP-01 | RT-02 | MVP | 1.5–2 | In-file overlap reported per line |
| RT-06 | 2A | Profile: postings card, district, school type, grades, login email; "Current school" labels | `repo/teacher/[id]/page.tsx`, `lib/rtt/progress.ts` | none | TP-01, TP-04, TP-08, PH-04 | RT-03 | MVP | 1–1.5 | Render tests |
| RT-07 | 2A | Current-school class-link filter | `lib/teaching/index.ts:46-73` | none | PH-05, TP-04 | — | MVP | 0.5–1 | Old learners invisible after transfer |
| RT-08 | 2A | Continuity of RTT content and roster after transfer | `lib/rtt/scope.ts`, `attendance.ts` | none | PH-04 | BQ-09 | Gated | 1.5–2.5 | Transfer-scope tests |
| RT-10 | 2B | Migration: `rtt_sessions` extension (shape CHECK, type, venue, status, cancel, sequence rule) and `rtt_attendance` extension (enrolment key, upsert target) | `schema/rtt.ts` | 2 alters | TR-02, AE-03, AE-06 | R2, P0-06 preflight | MVP | 1.5–2.5 | RTT upsert unchanged; subject-less RTT row refused |
| RT-11 | 2B | `programme_id = RTT` in RTT readers (admin hygiene); cancelled marked | `synchronous/page.tsx`, `attendance.ts`, `progress.ts` | none | TR-02 | RT-10 | MVP | 1–1.5 | test_064 green; admin calendar excludes non-RTT |
| RT-12 | 2B | Migration: certifications, programme_staff, session_staff, training_observations, `has_active_certification()` | `schema/training.ts` (new) | 4 tables + function | IA-01, PM-06, TA-01..04, AE-10 | RT-10 | MVP | 1.5–2 | CHECK and composite-FK refusals tested |
| RT-13 | 2B | `_post/019` triggers on INSERT **and UPDATE** (session schedule, programme, cohort, status; staff validity, cohort, certification; certification validity and revoke); NULL `scheduled_at` rule; REVOKE FROM PUBLIC | `_post/always/002`, `db-errors.ts` | triggers | TA-04 | RT-12 | MVP | 3–4.5 | Raw SQL and CSV refuse uncertified; edits that break consistency refused |
| RT-14 | 2B | Capability map, `actorContext`, `requireCapability` | `auth.ts`, `lib/guards.tsx`, `lib/api-guards.ts` | none | IA-01 | F1-04, RT-12 | MVP | 2–3 | TS map equals trigger map; revocation next request |
| RT-15 | 2B | Certifications entity (no CSV, no delete; revoke fields not grid-editable); revoke action cascade | `admin/entities` | none | TA-04 | RT-13, F1-05 | MVP | 1.5–2.5 | Dependents revoked atomically |
| RT-16 | 2B | Staffing via registry (sessions, programme-staff, session-staff; soft remove; certification labels) | `admin/entities/rtt-sessions.ts` + new | none | TA-01, TA-02, TA-07, TA-09 | RT-13 | MVP | 2–3 | Inconsistent staffing gets translated message and 23514 |
| RT-17 | 2B | Trainer attendance (`canMarkAttendance`, edit window, enrolment roster) | `attendance/**`, `lib/rtt/attendance.ts` | none | TA-08, TR-02 | RT-14 | MVP | 2–3 | Admin path unchanged; other ids 404 |
| RT-18 | 2B | `/training` workspace | new, `proxy.ts` | none | TA-01 | RT-14, P0-09 | MVP | 1.5–2.5 | Only staffed sessions listed |
| RT-19 | 2B | `navFor(role, ctx)` merge; scoped nav counts | `config/nav.ts`, layout, nav components | none | IA-01, PM-07 | RT-14, P0-09 | MVP | 1–2 | No-grant nav byte-identical |
| RT-20 | 2B | Training observation form; calendar shows staffed trainers | new, `synchronous/page.tsx` | none | TA-05, TA-06 | RT-14, RT-18 | MVP | 1.5–2.5 | Only staffed observer writes; immutable after submit |
| RT-21 | 2B | Capability `subject.read` for staffed sessions | `lib/rtt/scope.ts` | none | TA-10 | BQ-40 | Gated | 1–1.5 | Trainer opens only staffed subjects |
| AS-01 | 3A | Migration: states, `districts.state_id`, designations, ascend_participants, consent_documents, enrolment ASCEND half, ASCEND programme and phases | `schema/ascend.ts` (new) | 4 tables + alters | AP-01..10, AE-01 | R4 | MVP | 2–3 | "na" shape valid; RTT pages unchanged |
| AS-02 | 3A | `_post/020` documents bucket; BUCKETS + `backup.sh` | `buckets.ts`, `scripts/backup.sh` | bucket | SC-06 | AS-01 | MVP | 0.5–1 | backup-sh and health green; no policies |
| AS-03 | 3A | `/api/documents` upload and read (9 MiB, sniff, sha256, owner resolver, awaited audit) | `app/api/documents` (new) | files rows | AP-07 | AS-02 | MVP | 2–3 | 413, 422, 404, 410 and 503 cases pass |
| AS-04 | 3A | Entities: ascend-participants (piiAudited, CSV, validation), designations, states; filter RTT pickers by partner geography | `admin/registry.ts`, `lib/rtt/scope.ts` | none | AP-01..09, AR-01 | AS-01 | MVP | 2–3 | Duplicates reported; RTT pickers unchanged |
| AS-05 | 3A | Consent lifecycle and queue; DR erasure runbook | `lib/consent`, `docs/operations.md` | none | AP-07, SC-01 | AS-03 | MVP | 2–3 | One current consent; erased returns 410 |
| AS-06 | 3A | ASCEND admin: overview, participant detail, member login link | `admin/programmes/**` | none | AE-09, PM-05 | AS-04, F2-04 | MVP | 2–3 | Double link refused |
| AS-07 | 3A | ASCEND delivery: non-RTT sessions, enrolment marking (new loader), webinar minutes, phase recording | entities, `attendance/**` | none | AE-02, AE-03, AE-06, PM-08 | RT-16, RT-17, AS-01 | MVP | 1.5–2.5 | Cross-cohort mark refused |
| AS-08 | 3A | `/programmes` participant view; projection in `lib/programmes/visibility.ts` | new | none | AE-09, SC-02 | AS-05, RT-19 | MVP | 2–3 | Own data only; field-by-field projection test |
| AS-09 | 3A | `lib/programmes/progress.ts` | new | none | AE-07 | AS-07 | MVP | 1–2 | Counts reconcile |
| AS-10 | 3B | Migration: assignments, attempts, files; approvals CHECK; `_post/021` immutability | `schema/assignments.ts`, `schema/teaching.ts` | 3 tables + CHECK | TR-03, TR-11, TR-14, AE-04 | R5 + F2-05 | MVP | 2–3 | Frozen attempt immutable |
| AS-11 | 3B | Assignment entity; `lib/assignments`; participant pages | new | none | TR-03, AE-04 | AS-10 | MVP | 2–3 | Double submit yields one pending |
| AS-12 | 3B | Approvals handler (admin deciders, explicit approvers, attempt N+1, in-transaction audit) | `lib/approvals/*` | none | TR-05, AE-05 | AS-11 | MVP | 2–3 | Only configured approvers notified |
| AS-13 | 3B | Trainer review (`scopeWhere` before limit; badge count via SQL) | `lib/approvals`, `lib/nav-counts.ts` | none | TR-05 | BQ-17 | Gated | 2–3 | Other-cohort trainer sees nothing |
| AR-01 | 4 | Completion action; cohort page (roster, phase matrix, indicators, consent flag) | `lib/programmes/completion.ts` | none | TR-12, AE-08, PM-05 | AS-09, AS-12 | MVP | 2–3 | Completion rolls back on audit failure |
| AR-02 | 4 | Programme reports; filtered named CSV with BOM; dashboard programme filter | dashboard, `admin/programmes/reports` | none | AR-02, TA-09 | AR-01 | MVP | 2–3 | Reconciles with SQL |
| AR-03 | 4 | Participation card (enrolments, roles, certifications, pairing; attribution rule) | `repo/teacher/[id]`, `rtt/page.tsx`, dashboard | none | TP-05, TP-06, TP-08, TR-13 | AR-01 | MVP | 1–1.5 | Shown only where `mayOpenTeacher` allows |
| AR-04 | 4 | Migration: mentor_meetings typed fields; orphan nulling; pairing `enrolment_id` | `schema/mentorship.ts` | alters + backfill | TR-06, TR-07 | R1 (number at merge) | MVP | 1.5–2 | Fixture with text durations migrates |
| AR-05 | 4 | Mentoring UI: soft cancel, counters, held/missed, WhatsApp `MM-` refuses cancelled | `mentorship/[pairingId]/*` | none | TR-07 | AR-04 | MVP | 2–3 | Cancelled row kept |
| AR-06 | 4 | Copy fixes (government-only, certification claims); hi/bo parity; human-reviewed Hindi consent | i18n | none | TP-07, AR-04 | AS-05 | MVP | 1–1.5 | Hindi signed off |
| QR-01 | 5 | Staging rehearsal per schema release | — | — | DM-01 | P0-02 | Blocker ×7 | 0.5–1 each | Gate checklist signed |
| QR-02 | 5 | Smoke extension (new prefixes, `/api/documents` 401, health, headers) | `tests/integration/smoke.test.mjs` | none | — | each release | MVP | 1–2 | Green on staging and prod |
| QR-03 | 5 | Post-deploy invariants (`catalog-check --post`): RTT programme, posting invariant, RTT enrolment invariant, RLS/grants/PUBLIC EXECUTE, table counts | `scripts/catalog-check.mjs` | reads | DM-02, SC-03 | P0-06 | MVP | 0.5–1 | Zero violations |
| QR-04 | 5 | UAT Workflows A–E with programme staff on staging | `docs/qa` | none | all | R7 on staging | MVP | 2–3 | Owner sign-off |
| QR-05 | 5 | Contracts: one active pairing; drop `duration_min` | migration, mentorship actions | constraint + drop | TR-06 | AR-05 + soak | Later | 1–2 | Zero duplicates pre-flight |
| QR-06 | 5 | Restore drill including documents; erasure runbook test | `scripts/restore.sh`, `docs/operations.md` | none | SC-01, SC-06 | AS-02 | MVP | 0.5–1 | Drill passes |
| QR-07 | 5 | Release docs: rollback floors, audit actions, PROGRESS ledger | docs | none | — | each release | MVP | 0.25–0.5 each | Merged with each release |

**Deferred items (signed-off deferrals):**
- SC-04 media TTL residual risk.
- SC-05 PDF route per-object authorization (DF-05 optional).
- AR-05 allocation notifications.
- Video evidence for assignments.
- Rubric scoring of training observations.
- Person directory.
- Attribution by posting at the time.
- Retention scheduler.
- Phone sign-in.

### G.3 Prioritisation

**First:** P0-01/02, then P0-03/04, then P0-05/08/06, then P0-07, then P0-09, then R1.

> **No migration merges to main before P0-01, 02, 03, 07 and 08 are done.**

**In parallel, from day 1 on branches:**
- F1-01, F1-04, F1-05, F1-08 and DF-02..04 (lib, auth and component files untouched by the redesign);
- schema drafts for F2-01 and RT-01/02;
- R3 alongside R2 and R4;
- AR-04/05 at any time after R1.

**Delay (gated or post-MVP):**
- RT-08 (BQ-09), RT-21 (BQ-40), AS-13 (BQ-17);
- QR-05 contracts;
- rubric scoring, video evidence, person directory, coordinator role (BQ-29), phone sign-in (BQ-22), request-account for members (BQ-33), notifications.

**Unnecessary (do not build):**
- a `people` master table;
- a separate ASCEND module or parallel session/attendance tables;
- multi-tenancy or per-programme RLS;
- roles in the JWT or hook changes;
- one enum value per persona;
- btree_gist EXCLUDE;
- new pgEnums;
- renaming `rtt_` tables (pinned by `test_013`);
- materialised progress views;
- a completion rules engine;
- signed URLs for documents.

**Do not touch:**
- Supabase Auth configuration and `_post/004`.
- The RLS and privilege posture (only EXECUTE revokes are added).
- Released migrations 0000–0043 and `_post/001–017`.
- `teachers.school_id` NOT NULL and its governance pins.
- The classroom observation workflow.
- Teach-back.
- The quiz and SCORM engines.
- `video_submissions` contexts and `_post/013`.
- The RTT attendance upsert target.
- The seed demo block.

### G.4 Testing and acceptance strategy (repo conventions)

**Tiers**
- governance: regex, structural rules.
- behaviour: node:test + tsx on real Postgres, with tagged worlds, rolled-back transactions and REPEATABLE READ for counts.
- scripts.
- integration smoke.
- **New `tests/upgrade/` tier.**

**Harnesses**
- New `_programme-world.ts` fixture.
- `_auth-harness.ts` for real `auth.ts` and proxy.
- Multi-role behaviour comes from database rows, never from the single-role stub.

**Required tests, by capability**

| Capability | Required tests |
|---|---|
| Least privilege | `proxy-role-matrix`, `api-role-matrix`, `role-member-deny` (sentinel role); governance `no-inverted-role-checks` |
| Revocation | `role-deactivation`: mentor, observer and member with a valid token; inactive record with live grants per BQ-20 |
| Audit | `audit-tx`: forced failure rolls back. `auditInTransaction` governance |
| Programme spine | `programme-schema`, `programme-phases`, `programme-enrolment` (duplicates via grid, CSV and races; N-1 phase insert) |
| Postings | `teacher-postings-{sync,overlap,backfill}`, `teacher-transfer`, `teaching-links-after-transfer`. Covers the full years-only case table (shared year, two moves in a year, unknown start, containment, concurrent overlaps, IST boundary, RESTRICT on school delete) |
| BD-4 | `certification-required` in raw SQL and app (none, other person's, revoked, expired on session date, CSV bypass, revoke vs allocate races, UPDATE-path edits) |
| Staffing, attendance, observation | `training-staff-rules`, `rtt-attendance-trainer-marking`, `attendance-enrolment`, `training-observation-authz`, `rtt-session-admin-calendar` |
| ASCEND and consent | `ascend-profile` ("na" shapes, years, language, CSV duplicates, projection), `document-upload`, `consent-erasure` (413, 422, storage and DB failure paths, 404, 410, 503) |
| Assignments | `assignment-review`, `assignment-immutability`, `approval-types-parity` (double submit, N+1 attempts, withdrawn participant, approver fan-out) |
| Progress, completion, reports | Reconcile with raw SQL; cancelled and withdrawn excluded |
| Mentoring | Soft cancel, counters, duration backfill, orphan nulling |
| Navigation | `nav-merge`: no-grant output byte-identical; multi-role combinations |
| Migrations | Snapshot; governance migration rules; upgrade and N-1 jobs; self-check raises and nothing commits |

**Edge cases covered across the suites:**
- one person in several programmes;
- one person holding several roles;
- transfer mid-cohort;
- incomplete historical years;
- duplicate imports;
- school or zone changes;
- participants with no school;
- withdrawn participants;
- revoked assignments;
- missing consent;
- failed uploads;
- interrupted submissions;
- concurrent admin edits.

**Acceptance per release:**
- all existing suites green (pin updates only where listed);
- upgrade and N-1 jobs green;
- staging rehearsal signed off;
- smoke and invariant SQL green.

**Workflow UAT (QR-04):**
- A: Nyoma 2022–2023 to Leh 2023–present.
- B: certify, staff, revoke.
- C: staff a session, mark attendance, observe.
- D: import, enrol, consent upload and verification.
- E: sessions, attendance, assignment review, completion.

**Deployment smoke tests**
- **Before:** catalog check matches; fresh backup off the box; CSV-import freeze; previous images present.
- **During:** the migrate log shows the self-check passed and no lock timeouts.
- **After, automated:**
  - health reports migrations equal to expected and storage including `documents`;
  - `/login` renders;
  - new prefixes redirect to `/login`;
  - `/api/documents` returns 401;
  - headers present;
  - verify-auth passes.
- **After, invariant SQL:** see QR-03.
- **After, manual on staging:**
  - teacher dashboard and `/rtt` unchanged;
  - mentor and observer counts unchanged;
  - member test account restricted;
  - revoked trainer refused on refresh;
  - consent view audited.

---

## H. Decisions, Risks and Approval Checklist

### H.1 Critical issues to resolve before development

1. **DevOps R-1.** What does a merge to `main` deploy, and where? The only evidence for Jenkins is the PR #23 branch text.
2. **A real staging environment**, with QA moved off the live database.
3. **PR #23 merged.** Without it, the per-request authorization reads would exhaust the 15-slot pooler.
4. **A read-only production catalog check**, because production drift is unverifiable here.
5. **A populated-database upgrade CI job.**
6. **The redesign committed, pushed and released**, before any feature UI.

### H.2 Business requirements needing clarification

There are 48 BQs.

**MVP-blocking (must be answered, or defaults accepted, in P0-11):**

| BQ | Question |
|---|---|
| BQ-02/03 | Every teacher is an RTT participant? Inactive teachers become `withdrawn`? Do RTT intake cohorts exist? |
| BQ-05 | Posting years: calendar or academic? Does a grid or CSV edit count as a transfer? |
| BQ-09 | Does a transferred teacher keep access to RTT content she started? |
| BQ-13 | Volunteer capabilities |
| BQ-14 | Trainer scope: programme or cohort? |
| BQ-16 | Can assistants mark attendance? What is the edit window? |
| BQ-17 | Who reviews submissions; resubmission rules |
| BQ-18 | Certification: who awards it, expiry, evidence, revocation effect; is "government teacher from Ladakh" enforced? |
| BQ-20 | Meaning of `teachers.active` / `mentors.active`, and lock-out with live duties |
| BQ-22 | Email availability and phone sign-in; allocation before a login exists |
| BQ-23 | "NA to all"; designation list; State/UT scope; ZEO/ZRP attached to a zone |
| BQ-24 | Consent: blocking or flag; retention; withdrawal; viewers; erasure reaching DR |
| BQ-25 | Completion criteria per programme |

**Other questions:**
- BQ-01 label for `member`.
- BQ-04 phase dates; meaning of "version".
- BQ-06 earlier schools outside the partner list.
- BQ-07 zone snapshot.
- BQ-08 report attribution.
- BQ-10 grades taught: derived or declared.
- BQ-11 school categories.
- BQ-12 teacher self-service on postings.
- BQ-15 phone visibility to staff.
- BQ-19 who reads training observations.
- BQ-21 teacher who also mentors.
- BQ-26 meaning of phase and webinar participation.
- BQ-27 shared webinars.
- BQ-28 mentoring rules.
- BQ-29 scoped programme admins.
- BQ-30 production data in staging; Jenkins owner.
- BQ-31 narrow existing mentor/observer over-breadth.
- BQ-32 participant-editable fields.
- BQ-33 request-account for members.
- BQ-34 back-entry of historical allocations.
- BQ-35 safeguarding of classroom videos as evidence.
- BQ-36 English teachers only.
- BQ-37 copy fixes.
- BQ-39 bulk onboarding and password handover.
- BQ-40 trainer access to RTT content.
- BQ-41 attributing classroom records to cohorts.
- BQ-42 outside-Ladakh geography in RTT views.
- BQ-43 institutions as a managed list.
- BQ-44 data-protection basis (DPDP Act 2023: notice, purpose, retention; needs legal review).
- BQ-45 one person in both programmes.
- BQ-46 ASCEND vs posting-history priority.
- BQ-47 registry grids vs bespoke screens.
- BQ-48 rename the redesign's "Programmes" label.

### H.3 Architecture decisions for your approval

These are ADR-01 through ADR-28. The ones that most shape the build:

| ADR | Decision |
|---|---|
| ADR-01 | Shared programme spine |
| ADR-02 | `member` base role |
| ADR-04 | Enrolment keyed by roster row |
| ADR-05 | Programme role vs session duty |
| ADR-06 | BD-4 enforced in the database |
| ADR-07 | Per-request authorization |
| ADR-10 | Postings with `teachers.school_id` kept |
| ADR-12 | Extend `rtt_sessions` / `rtt_attendance` |
| ADR-16 | `documents` bucket and proxied reads |
| ADR-18 | In-transaction audit |
| ADR-20 | Harden first |
| ADR-24 | Keep the RLS posture |

### H.4 First implementation milestone

**Phase 0 complete, then R1 on production.**
- Real staging exists.
- PRs #23–#27 merged.
- Catalog check and upgrade CI in place.
- Redesign released.
- Least-privilege allow-lists, `actorStatus`, `recordAuditTx` and the registry audit flag shipped.
- DF-01..04 fixed.
- The inert `member` value added.

**User-visible result:**
- Deactivation and role changes apply immediately for everyone.
- Drafts behave as their copy says.
- The upload tray finishes.
- Session deletes no longer orphan videos.
- Account approval no longer duplicates teachers.

**Acceptance:**
- the executed role matrix and all suites green;
- staging rehearsal signed off;
- invariants clean.

### H.5 Changes recommended first

1. P0-01 and P0-02.
2. P0-03 and P0-04.
3. P0-05, P0-08 and P0-06.
4. P0-07.
5. P0-09.
6. F1-01..05, F1-08, DF-01..04, F1-06 and F1-07, in that order.

### H.6 Things to preserve unchanged

These are the "Do not touch" items in G.3:
- Supabase Auth, the access-token hook and the RLS posture.
- Released migrations.
- `teachers.school_id` semantics and its governance pins.
- The classroom observation, teach-back, quiz, SCORM and video context flows.
- The RTT attendance upsert target.
- All existing record IDs.
- Nav for any user who holds no new grants.

### H.7 Missing repository or Supabase evidence

| Missing evidence | How to obtain it |
|---|---|
| Production schema, ledgers and RLS/grants state; PG major; table volumes | P0-06, run by IT |
| Jenkins job trigger, branch, host and owner | P0-01 |
| Supabase dashboard settings: JWT expiry (README recommends 900 s; default 3600 s), signing algorithm, access-token hook enabled, exposed schemas, SMTP | IT / Supabase dashboard |
| GitHub branch protection and environment secrets | Repo admin |
| Production data shapes: distinct `rtt_sessions.type` values, non-numeric meeting durations, orphan recordings, duplicate active pairings, district names | P0-06 |
| Whether QA test records remain on the live site | Live QA cleanup is still pending from 9 Oct |

### H.8 Overall readiness and next action

**Readiness: ready to start Phase 0 now. Not ready for any schema change on production.**
- The codebase can absorb RTT and ASCEND incrementally, with low architectural risk.
- The main risks are operational (deploy path, rehearsal, drift) and business-definitional (the 13 MVP-blocking BQs).
- Branch work on lib, auth and schema drafts can begin immediately.

**Next action (requires your approval):**
1. Approve, or adjust, ADR-01/02/05/07/10/12/16/18/20 and the MVP scope.
2. Answer or accept defaults for the MVP-blocking BQs.
3. Authorise Phase 0: P0-01..11, with IT engaged for R-1, staging and the catalog check.
4. Separately decide the posting-history vs ASCEND priority (BQ-46). The default order is R3 before R5.

---

**I have completed the Goldenmile LMS architecture audit and integration plan. Would you like to approve the recommended approach, adjust the scope, or review the proposed database and role architecture before implementation?**
