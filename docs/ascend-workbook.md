# ASCEND workbook and phone app

What the module does, the rules that must survive a change, and how to switch it off. Specification: `specs/174-ascend-workbook/`. Content loader: [workbook-loader.md](workbook-loader.md). Phone app: [mobile/README.md](mobile/README.md). Audit actions: [audit-actions.md](audit-actions.md).

## What it does

| Part | Who | Where in the code |
|---|---|---|
| Read, watch, answer, private notes, submit | ASCEND participants | `programmes/learn`, `programmes/notes`, `components/workbook/*` |
| Write, check and publish activities; media with rights, captions, transcript | Programme and super administrators | `admin/programmes/workbook`, `components/workbook/editor/*`, `lib/workbook/{curriculum,publish,media}.ts` |
| Release to a cohort, exempt, follow progress, audited CSV | Programme and super administrators | `lib/workbook/{release,metrics}.ts` |
| Review of submitted work | The reviewers of today | the approvals queue |
| Phone app | Everybody who may sign in, only when switched on | `api/app/v1`, `lib/workbook/sync.ts`, `apps/mobile` |

The rules of an activity (what is shown, what is missing, what is finished) are in `packages/shared/src/workbook` and are used by the website, the server and the phone.

## Rules that must survive a change

- **Two places for text.** Answers GML may read are in `assignment_submissions.answers`. Private notes are in `workbook_notes`, and work that lost a conflict is in `workbook_saved_copies`. The last two are never named by an administrator's page, a report or an export. Text never moves from one place to the other without its author.
- **One way to submit:** `submitWorkbookAttempt`. Every older route refuses workbook tasks, and so does the database.
- **A published version never changes.** A cohort changes version only when somebody decides it, and a person who has started keeps the version.
- **Every access goes through `workbookAccess`.** The application connects as the owner of the tables, so row-level security does not help a forgotten check.
- **Lock order:** module, activity, version, media; then person, task, attempt, enrolment, consent; then release and progress. Two functions with another order can block each other.
- Nothing is scored. A practice answer is not stored as a result, and no leadership style is computed.
- Released migrations are not edited, and no function that existed before `0053` was replaced.

## Switches

| Setting | Default | Effect |
|---|---|---|
| `APP_API` | off | `on` opens `/api/app/v1` and its token sign-in. Off: every route there answers 404 |
| `APP_OFFLINE_DAYS` | 14 | How long a phone shows what it holds without contact, 1 to 60 days |
| `APP_MIN_VERSION` | none | An older app, or one that does not say its version, gets 426 on every route but signing out. It shows "Install its latest version" and keeps what is unsent |
| `WORKBOOK_TRAINER_ACCESS` | off | `on` lets trainers read the published activities of their own cohorts, nothing else |

`docker-compose.yml` passes none of them to the app, on purpose. Each needs GML's decision before real use.

## Stop it without losing anything

1. **One activity:** Workbook, the activity, **Stop**. People can still read their own work.
2. **One video, file or reading:** Media, **Stop using this**. It is hidden everywhere at once, for good.
3. **The phone app:** remove `APP_API`. Work waiting on phones stays there and is sent when it is on again.
4. **A new database check blocks ordinary work:** drop that one trigger (the names are at the top of `_post/030`, `_post/031` and `_post/032`); the older functions were never touched. Stop the workbook releases until it is corrected.
5. **Remove it all:** `specs/174-ascend-workbook/contracts/remove-0055.sql`, then `remove-0054.sql`, then `remove-0053.sql`. Only while no participant has work and no quiz uses what `0055` added: they refuse otherwise. After that, stop releases instead and correct with a new migration.
