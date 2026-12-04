# Spec 172 — Programme foundation (RTT + ASCEND)

## Why

Document B (`GML LMS (Roles and Responsibilities).docx`, 16 Oct 2026) asks for:
- teacher posting history;
- programme-specific roles (trainer, assistant trainer, indigenous trainer, observer, mentor, volunteer), with one person able to hold several;
- richer training records;
- a second programme, ASCEND, for education leaders.

The audit (`plan.md`, sections B–C) traced 93 requirements against `origin/main` `fcf6535`.

## Scope

The MVP in `plan.md` §G: Phase 0 readiness, then releases R1–R7. Each requirement has an ID (IA-, TP-, PH-, PM-, TA-, TR-, AP-, AE-, AR-, SC-, DM-), traced in `plan.md` §C.2 and mapped to tasks in `tasks.md`.

## Owner decisions (binding)

- **BD-1:** ASCEND participants, trainers, assistant and indigenous trainers, training observers and volunteers all sign in.
- **BD-2:** Posting history is recorded in years only. The current posting is open-ended.
- **BD-3:** ASCEND v1 is tracking only. No ASCEND content is held in the LMS.
- **BD-4:** Indigenous-trainer certification is recorded, and is required before assignment.

Other business rules are open questions (`decisions.md`). None is invented in code.

## Constraints

- Reuse Supabase (Postgres, Auth, Storage), Drizzle and the migration runner.
- Changes are additive and backward-compatible: expand-only, N-1 compatible.
- No edits to released migrations (pinned by `tests/governance/test_182`).
- Authorization is enforced on the server. The app connects as owner, so RLS does not protect application reads.
- No multi-tenancy, no second database, no new auth.
- No production migration, deploy, merge to `main` or live-data change without explicit owner approval.

## Acceptance

`plan.md` §G.4: every release passes all suites, the upgrade check and a staging rehearsal. Workflows A–E pass UAT with programme staff.
