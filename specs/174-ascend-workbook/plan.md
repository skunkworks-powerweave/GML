# Plan

| Part | Where |
|---|---|
| Activity definition, visible blocks, answer check, progress maths | `packages/shared/src/workbook/` |
| Tables | `packages/db/src/schema/workbook.ts`, migration `0053_ascend_workbook.sql` |
| Database rules | `_post/030_ascend_workbook_guards.sql` |
| Phone sync tables and rules | `packages/db/src/schema/app-sync.ts`, `0054_app_sync.sql`, `_post/031_app_sync_guards.sql` |
| Marked assessments: tables and rules | `packages/db/src/schema/quizzes.ts`, `0055_quiz_versions.sql`, `_post/032_quiz_version_guards.sql` |
| Server logic | `apps/web/src/lib/workbook/` |
| Participant pages | `apps/web/src/app/(authenticated)/programmes/learn/`, `programmes/notes/` |
| Administrator pages | `apps/web/src/app/(authenticated)/admin/programmes/workbook/` |
| Phone app | `apps/mobile/`, `apps/web/src/app/api/app/v1/` |

## Order
Foundation, web pilot (one activity from start to report), Android offline proof, all activities and the
editor, full offline, whole ASCEND app, RTT in the app, assessments, final checks, release preparation.

## Database change in short
Nine new tables and four columns on `assignment_submissions`. No existing function or trigger is replaced.
Three existing tables gain one extra check on each write; ordinary rows leave it at the first line.
The phone's sync adds two tables, one column on `learning_media` and one more file kind.
Marked assessments add one table (`quiz_versions`), a programme and a practice switch on a quiz, marks and several right
answers on a question, and the version on an attempt and on a result. One existing check is replaced under its own name:
`quizzes_one_scope` now also accepts a programme. A quiz that uses none of it is stored and answered as before.
To remove everything while no participant has work: `contracts/remove-0055.sql`, then `contracts/remove-0054.sql`, then
`contracts/remove-0053.sql`.
