# Learning-experience branch: handover (18 Dec 2026)

Branch `feat/gml-learning-experience`, on top of `origin/main` at `672aad7c` (v1.0.0-rc.2, production). The branch also contains the ASCEND MEL branch `feat/ascend-mel` (`457daf90`). The branch was pushed to origin once, on 18 Dec 2026, at the owner's request (branch only). **No pull request exists, nothing was merged into `main` and nothing was deployed**; `main` is unchanged. Any pull request, merge or further push needs the owner's approval in words. A merge to `main` is a production deploy (external build job, see `IT-HANDOVER.md`). This repository is public: this document contains no credentials, addresses or personal data, and none may be added.

## What the branch changes

No role, permission or application table was added or widened. The only new migrations are the ones that came with the MEL branch: `0052_ascend_mel.sql` and `_post/029_ascend_mel_guards.sql` (additive; `scripts/upgrade-check.sh origin/main` passes).

| Area | What was built |
|---|---|
| Learner history protection | Deleting an RTT lesson or reading is refused while any teacher has marked it done (single and bulk, inside the existing delete transaction). Optional database-level hardening `0053_learning_records_restrict.sql` is **not** applied; it needs separate approval and a database review. |
| Learning experience | Lesson page with Mark as done, Previous and Next, outline; progress bars on module, subject and phase; "Continue" that goes to the next activity the learner can do; Home with programmes, to-dos, upcoming sessions and recent feedback; Assignments link for RTT teachers. Progress is six separately labelled kinds, never one blended score (see the master plan section 9). |
| ASCEND MEL (local integration) | Journey stepper; consent and questionnaire task states; findings F1 to F4 fixed (consent precedence incl. legacy erased rows, export filters, export audit fails closed, questionnaire version message). Named CSV export is admin-only and audited. |
| Administration | Curriculum tree, learner preview (writes nothing), module completion report with CSV, PDF readings (upload on the readings form, served only to learners the RTT scope shows the subject to), lesson video (generic videos uploaded by an administrator only). |
| Professional development | "Mentees needing attention" for mentors (own active mentees, mentorship gate), observation lifecycle timeline, "My record" (`/record`). Worker notification when a video is ready. |
| Help and UAT support | Guided tours on every signed-in screen, a help button, feedback capture, and role guides (source `docs/user-guides`, built to PDF). |

## Where the code is

- Delete guard: `apps/web/src/admin/entities/rtt-lessons.ts`, `rtt-readings.ts`, `rtt-progress-guard.ts`.
- Progress functions: `apps/web/src/lib/learning/` (`progress.ts`, `record.ts`); RTT scope predicate `lib/rtt/scope.ts`; lesson page `(authenticated)/rtt/subject/[id]/lesson/[lessonId]`.
- MEL: `lib/mel/`, `docs/ascend-mel.md`.
- Mentor list and timeline: `lib/observation/timeline.ts`, `components/observation/CycleTimeline.tsx`, mentorship pages.
- Lesson video access: `lib/rtt/lesson-video.ts`. Reading PDF route: `api/media/reading/[id]`. Worker notification: `apps/worker/src/notify-ready.ts`.

## Verification at the last full run

Behaviour suite at `1420c45a`: 2065 tests, 2060 pass, 0 fail, 5 skipped (the same five as before). Later commits change only CSS and one check script (targeted and `ui-*` behaviour 196/196). Governance 1711 pass, scripts 145/145, lint 0 errors, `pnpm -r typecheck` 0, upgrade-check from `origin/main` passes. Browser journeys on a disposable stack: learning (08) 32/32 on desktop and phone with 0 axe violations, MEL (07) 12 pass and 6 skipped by design, tours 106/106 on desktop and phone.

Two browser tests also fail on `origin/main` and were not fixed: a refused page answers HTTP 200 with the Forbidden page instead of 403 under `next start`, and a test expects "Good morning" while the greeting is "Late night" from 00:00 to 05:00 IST (it passes after 05:00).

## Owner decisions in force

1. Local MEL integration and local user testing are approved; production release is not.
2. Self-reported lesson completion is acceptable.
3. Quizzes, SCORM and readings stay at subject level for this release.
4. Certificates are deferred.
5. No remote push without explicit approval (the feature branch was pushed once, 18 Dec; a pull request or merge needs a new yes).
6. Hindi and Bhoti text is draft until a native speaker reviews it.
7. The work was started after a restart, with bounded resource use.

## Before this can go to production (none of it done)

1. Owner approval to open a pull request and to merge it.
2. The ASCEND release items listed in `docs/ascend-mel.md` (R-01, R-02, R-04, R-05, R-06; R-07 and R-08 are product questions), the named-export decision (R-09, recorded in the MEL handover kept outside this repository), and a database backup by the operations team.
3. Native review of the Hindi and Bhoti strings.
4. A decision on migration 0053 (optional).
5. Completion of the owner's user testing (6 of 46 passed at the time of writing) and triage of the stakeholder feedback.

## Known limits

- The throttled-network browser test measures page documents and readiness, not the video player's own buffering.
- A lesson video must be uploaded and transcoded through Uploads first; there is no upload button on the lesson form.
- The mentor's Home to-do runs a few queries per mentee. Fine at tens of mentees; revisit before hundreds.
- The learning experience has no draft and publish, versioning, copying, drag-and-drop ordering, certificates, saved video position, offline use or e-mail notifications.

## Working on it

Run checks the way CI does (`.github/workflows/test.yml`): static (`pnpm lint`, `pnpm -r typecheck`), governance, behaviour tests against a real Postgres, upgrade-check, then browser journeys. The local helper scripts that wrap them on the owner's computer are described in the private workspace handover, not here. Read `apps/web/AGENTS.md` and `node_modules/next/dist/docs/` before writing application code: this Next.js version has breaking changes. Do not run `next build` in a worktree that is serving a running app.

Two worktrees exist for this branch on the owner's computer: the working one (this branch) and a detached stakeholder copy at the same commit that serves the remote testers. Changing code on this branch does not change what the stakeholder copy serves.
