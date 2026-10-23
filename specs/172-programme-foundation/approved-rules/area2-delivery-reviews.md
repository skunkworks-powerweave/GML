# Area 2: training delivery, reviews and trainer scope

Owner approvals AP-D, AP-E and AP-F (23 Oct 2026), plus the admin correction route for completion: the Programme enrolments data table's Status column.

**Baseline read.** `feat/programme-foundation` in `D:/GML/wt-docs`. HEAD is now 6af2239, which changes only `decisions.md` relative to c95b60a; code is identical. Also read: `integration/redesign-programmes` in `D:/GML/gml-integration` (acf44b8) and `task/bq-20-proposed` in `D:/GML/wt-bq20` (16d0d4b).

Line numbers below are from the feat worktree unless a path is marked *(integration)*.

---

## 0. Summary of the design

| Req | Change in one line | Schema |
|---|---|---|
| D | Remove the `attendance.mark` capability and add `attendance.view`. The sheet's save action becomes admin-only (`requireRole`). Trainers and assistants get a read-only sheet. Every save is audited inside its transaction with a per-row diff. The `rtt-attendance` grid becomes admin-read and audited in its transaction | none |
| E | The approvals engine gets one hook, `scopeFor` (an SQL predicate on `approvals.item_id`, applied before the 200-row cap), plus `scopedDecisions`. The assignment handler uses them for trainers whose live role has the new **Reviews submissions** flag, within the role's programme or cohort. `/approvals` pages admit any login that decides something. The attempt is shown inline on `/approvals/[id]`. `/api/documents` serves evidence to in-scope reviewers. A badge appears on the Training nav item | `programme_staff.reviews_submissions` |
| F | Visibility already follows duties. Three additions: (1) RT-21, a read-only `/training/material/[sessionId]` for the trainer duty on RTT sessions; (2) a non-blocking "government teacher in Ladakh" notice when a certification is saved; (3) reviewers are shown names, never e-mails. Expiry and revocation are already enforced; this adds one regression test for natural expiry | none |
| Grid | The registry `validate` hook receives the actor. The enrolment rule refuses a change of one's own enrolment's status, and a closed status on one's own new enrolment. Any move into or out of `completed`/`not_completed` needs a fresh reason. This applies to the grid and CSV alike | none |

**Only one migration.** `00NN_programme_staff_reviews.sql` (numbered; 0051 if it merges first). No `_post` file.

---

## 1. D: attendance is recorded and corrected by GML administrators only

### 1.1 Current behaviour (evidence)

**Trainers mark attendance.**
- `apps/web/src/lib/training/access.ts:35`: `Capability` includes `"attendance.mark"`.
- `:42-47`: `DUTY_CAPABILITIES.trainer` includes it.
- `apps/web/src/lib/guards.tsx:40-47`: `requireAttendanceMarker` lets an admin through, else `requireCapability("attendance.mark")`.
- `app/(authenticated)/attendance/[rttSessionId]/actions.ts:31`: the save action uses that guard, so a staffed trainer saves marks.
- `app/(authenticated)/attendance/[rttSessionId]/page.tsx:60` and `:138`: the same guard, and the editable form is always rendered.

**Entry points for trainers.**
- `app/(authenticated)/training/page.tsx:72-75`: "Take attendance" for duties with `attendance.mark`.
- *(integration)* `app/(authenticated)/dashboard/programme-todos.ts:56-62`: Home "Mark attendance … N not marked" rows for those duties.

**Assistants.** No capability today. The e2e test expects the sheet to be refused *(integration `tests/e2e/03-ascend.spec.ts:326-338`)*.

**Audit.**
- `actions.ts:62-70`: `recordAudit` runs *after* commit, with counts only (`changed`, `counts`, `allPresent`). The audit cannot say which mark changed from what.
- `lib/rtt/attendance.ts:337-391` and `lib/training/attendance.ts:181-243`: the upserts run outside any transaction.

**Data grid.**
- `admin/entities/rtt-attendance.ts:19`: `readRoles` includes `mentor`. This is dead in practice: proxy `/admin` is admin-only (`proxy.ts:77`) and export is filtered to admins (`admin/access.ts:43`).
- `:20`: `mutateRoles` is admin-only.
- No `auditInTransaction`; grid writes are audited after commit (`admin/data/[entity]/actions.ts:271-277`, `withAudit`).

**CSV.** The import route checks `mutateRoles` (`app/api/admin/data/[entity]/import/route.ts:43`), and `csv.ts:291` does too. Both are already admin-only.

**Other writers.** Only `lib/rtt/attendance.ts:366` and `lib/training/attendance.ts:214` insert into `rtt_attendance` (grep). The seed and the purge are scripts, not routes.

**List page.** `/attendance` list is admin-only (`attendance/page.tsx`, `requireRole`).

**Proxy.** `/attendance` and `/training` are `loggedIn` (`proxy.ts:98,100`). The pages decide.

**No 7-day window exists.** Nothing to remove.

### 1.2 Change

**Schema.** None. Existing marks, `marked_by_user_id` (trainers' marks keep naming them) and `minutes_attended` are untouched.

**`apps/web/src/lib/training/access.ts`**
```ts
export type Capability = "session.view" | "roster.view" | "attendance.view" | "material.read" | "observation.write";
export const DUTY_CAPABILITIES: Record<SessionDuty, readonly Capability[]> = {
  trainer: ["session.view", "roster.view", "attendance.view", "material.read"],   // material.read: RT-21, section 3
  assistant_trainer: ["session.view", "roster.view", "attendance.view"],          // read-only, assistant projection
  training_observer: ["session.view", "observation.write"],
  support: ["session.view"],
};
export const roleLiveToday = …   // now exported, for lib/programmes/review.ts (section 2)
```
- No write capability for attendance remains. A duty can never write a mark, by type.
- Update the header comment ("Assistants do not mark attendance until BQ-16…") to AP-D.

**`apps/web/src/lib/guards.tsx`.** Replace `requireAttendanceMarker` with:
```ts
/** The attendance sheet of `sessionId` (AP-D): admins record and correct; a live duty with attendance.view reads. */
export async function requireAttendanceViewer(sessionId: string) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (hasAnyRole(session.user.role, ADMIN_ROLES)) return { session, canEdit: true, viewer: "admin" as const };
  const { duty } = await requireCapability("attendance.view", sessionId);   // else notFound, as today
  return { session, canEdit: false, viewer: duty.duty };
}
```

**`app/(authenticated)/attendance/[rttSessionId]/actions.ts`**
- Start with `const session = await requireRole([...ADMIN_ROLES]);`, before any parsing. A signed-out user goes to `/login`; any non-admin, staffed or not, goes to `/forbidden`.
- Then run the save and its audit in one transaction:
```ts
const result = await db.transaction(async (tx) => {
  const r = (await cohortSession(tx, sessionId)) ? await markCohortAttendance(tx, input) : await markAttendance(tx, input);
  if (r.ok && r.changed > 0)
    await recordAuditTx(tx, { action: "rtt.attendance.marked", entityType: "rtt_session", entityId: sessionId, userId: session.user.id,
      metadata: { changed: r.changed, counts: r.counts, allPresent, changes: r.changes } });
  return r;
});
// redirect()/notFound() only after the transaction (they throw).
```
- Keep `exceptUserId: session.user.id`. SEC-7 still applies: nobody marks her own row, admins included.

**`lib/rtt/attendance.ts` (`markAttendance`) and `lib/training/attendance.ts` (`markCohortAttendance`)**
- Before the upsert, read the current marks of the wanted keys with `.orderBy(rttAttendance.id).for("update")`. The fixed order avoids deadlock between two admins saving the same sheet.
- Add `teacherId` / `enrolmentId` (and `minutesAttended`) to `.returning(...)`.
- Return `changes: Array<{ teacherId | enrolmentId; from: AttendanceStatus | null; to; minutesFrom?; minutesTo? }>`, the rows actually written.
- `MarkResult`'s ok branch gains `changes`.
- Both functions keep taking `db`, so callers pass `tx`. They still work outside a transaction; the *(integration)* dashboard test calls `markCohortAttendance(appDb(), …)`.

**`app/(authenticated)/attendance/[rttSessionId]/page.tsx`**
- Use `requireAttendanceViewer`.
- `canEdit` renders today's form.
- Otherwise render a read-only roster in the same `<ul>`, keeping the `data-teacher-id` / `data-enrolment-id` attributes for E2E selectors. Each row shows the name, the projected "about" line, a status chip (or "Not marked yet"), minutes when a webinar mark has them, and "Marked by …".
- There is no `<form>`, no inputs and no hidden session id. The page opens with the note `rtt.marking.readOnly`.
- The viewer's own row stays excluded (same `except`).
- The back link is already `/training` for non-admins (`:94`).

**`app/(authenticated)/training/page.tsx:72-75`.** `can.includes("attendance.view")` shows `t("viewAttendance")` linking to `/attendance/${s.id}`. It is shown for cancelled sessions too: viewing is harmless.

**`admin/entities/rtt-attendance.ts`**
- `readRoles: ["programme_admin", "super_admin"]`.
- `auditInTransaction: true`, so every grid or CSV correction commits with its `admin.row.update` diff.
- Rewrite the header comment: corrections happen here or on the sheet; admins only (AP-D).

**`docs/audit-actions.md:254`.** Who is "admins only". Metadata gains `changes` (ids, from, to, minutes). The row is now written in the save's transaction. `rtt-attendance-marking.test.ts:290` reads this row.

**i18n (en, hi, bo).**
- `training.json`: remove `takeAttendance`; add `viewAttendance` ("View attendance").
- `rtt.json`: add `marking.readOnly` ("Attendance is recorded and corrected by GML administrators. This is a read-only view.").
- hi/bo: drafted, same ICU arguments (none). They join the unreviewed register (AP-K).

**Integration branch only.**
- `dashboard/programme-todos.ts`: delete `notMarked` and the `markers`/`past` block (`:32-39`, `:56-62`). Keep the sessions row and the next-session row.
- Delete `home.json` `todos.markAttendance` (en, hi, bo).
- The admin-side reminder is the `/attendance` list's marked counts.

### 1.3 Authorization and bypass routes, all server-side

| Route or path | After |
|---|---|
| `saveAttendanceAction` (`/attendance/[id]` form post, any crafted post) | `requireRole(ADMIN_ROLES)`. Everyone else: `/forbidden`; nothing read or written |
| `/attendance/[id]` page | Admin: edit. Live `attendance.view` duty: read-only. Anyone else: `notFound` |
| `/attendance` list | Unchanged, admin-only |
| Grid `/admin/data/rtt-attendance` create/update/delete, bulk delete | Proxy admin-only, plus `mutateRoles` admin; audited in the transaction |
| CSV import `POST /api/admin/data/rtt-attendance/import` and the grid CSV action | `mutateRoles` admin (`import/route.ts:43`, `csv.ts:291`) |
| CSV export | `exportRolesFor` = admins |
| Home todos *(integration)* | Marking rows removed |
| `/training` | Read link only |
| Any other module | Governance rule: only the two lib files insert into or update `rtt_attendance`, and only the admin action calls them |

**Volunteers.** A volunteer gets exactly the duty's capabilities (BQ-13; `test_184`). A volunteer trainer or assistant reads; observer and support volunteers see no sheet.

**Participants.** Unchanged: their own marks are read-only on `/programmes` and on the RTT subject page.

### 1.4 Tests

**Behaviour tests to change**
- `tests/behaviour/rtt-attendance-marking.test.ts`
  - Rewrite `:165` "a trainer staffed on a session takes its attendance…" as "a trainer staffed on a session views its attendance read-only; nobody but an admin saves".
  - Trainer and assistant open the page: no `<form>`, no `input[type=radio]`, the rows and their marks are shown, and the assistant row has no consent chip.
  - `save()` as trainer, assistant, volunteer trainer, observer and support returns `{kind:"redirect", location:"/forbidden"}`, and `marks()` is unchanged.
  - Observer and support pages: `notFound`. After a revoke: page `notFound`.
  - `:134`: non-staff `save` expectations change from `notFound` to `/forbidden`.
  - `:266`: the audit row now carries `changes` with `from`/`to`.
  - New assertion that the mark and its audit row commit together: make `recordAuditTx` fail (stub, as `audit-in-transaction.test.ts` does) and check that no mark was written.
  - Keep the SEC-7 test at `:469` as it is.
- `tests/behaviour/cohort-attendance.test.ts:27`
  - Saves already sign in as admin. Add: a cohort trainer and an assistant open read-only; minutes are shown read-only; the trainer's crafted save gets `/forbidden`.
- `tests/behaviour/training-access.test.ts`
  - `dutyFor(ctx, "attendance.mark", …)` becomes `"attendance.view"`.
  - New assertion: no `Capability` names a write except `observation.write` (`Object.values(DUTY_CAPABILITIES).flat()`).
- `tests/behaviour/training-workspace.test.ts:90`
  - Trainer and assistant rows link "View attendance"; observer and support rows do not.
  - The integration copy differs; resolve in the port task.
- *(integration)* `tests/behaviour/dashboard-programmes.test.ts:153-197`
  - Remove the "Mark attendance" assertions. Assert that staff Home has the sessions row and the next session, and no marking row for anyone.

**Governance test (new): `tests/governance/test_186_attendance_admin_only.test.mjs`**
- Comments are stripped before matching.
- (a) `insert(rttAttendance)` and `update(rttAttendance)` appear only in `lib/rtt/attendance.ts` and `lib/training/attendance.ts`.
- (b) `attendance/[rttSessionId]/actions.ts` contains `requireRole(` with `ADMIN_ROLES` and contains no `requireCapability`.
- (c) `lib/training/access.ts` contains no `attendance.mark`.
- (d) `admin/entities/rtt-attendance.ts` names no role outside admins in `readRoles` or `mutateRoles`.

**E2E (integration branch; feat has only 01-02)**
- `03-ascend.spec.ts:277`
  - Change to: `progadmin` opens Webinar 1 from `/admin/data/rtt-sessions` (row link "Attendance") and takes the marks with minutes (same refusal and save checks). Rows say "Marked by Demo Programme Admin".
  - New test: `stanzin` opens "View attendance" and sees a read-only sheet (no radios, no Save) with the same marks.
- `03-ascend.spec.ts:326`: `deachen` gets "View attendance" and a read-only sheet without consent chips. `/attendance` (the list) stays forbidden.
- `04-rtt.spec.ts:87`
  - Change to: `progadmin` marks Reading comprehension from `/attendance` (Tsering present, Fatima late).
  - `rinchen` then views it read-only (not on her own roster); `tsering` (`:119`) still sees Present.
  - `:322` (iqbal): "View attendance".
  - `:134` (karma): no attendance link.
- `05-admin.spec.ts:140`: "Take attendance" becomes "View attendance" (count 0 for support).
- `06-phone-pages.spec.ts:55`: stanzin's read-only sheet on a phone holds the marks the admin took.
- Order: `03` must mark through `progadmin` before stanzin views. The project chain in `playwright.config.ts` already serialises specs.

### 1.5 Risks, concurrency, rollback

- **Operational.** From the release on, trainers cannot mark. Admins must take over the marking of upcoming sessions. Release note and demo script must say so.
- **Concurrency.** Two admins on one sheet serialise on the locked rows. A brand-new row raced by two saves resolves through `ON CONFLICT`, but the second audit's `from` reads `null`. This is rare; documented in the code as `shortcut:`.
- **Rollback floor.** No schema change, so any image runs. An older image re-enables trainer marking (a policy regression, not corruption). Do not roll back past this release without the owner's agreement.

---

## 2. E: assignment reviews by administrators and assigned trainers

### 2.1 Current behaviour (evidence)

**Handler.** `lib/approvals/handlers/assignment-submission.ts`.
- `:9-10` says trainer review "waits on BQ-17".
- `:24`: `deciderRoles` is admin-only. There is no `canDecide` and no `approverUserIds`, so the default notifies every active admin (`lib/approvals/index.ts:88`).
- `:81`: `describe().href` is `/admin/programmes/submissions/${id}`, an admin-only page (`admin/programmes/submissions/[id]/page.tsx:26`).

**Engine.** `lib/approvals/index.ts`.
- `:127`: decisions need a system role in `deciderRoles`.
- `:180`: `decidableTypes(actor)` is role-only and synchronous.
- `:242`: `limit(opts.limit ?? 200)`.
- `:251`: `canDecide` is filtered *after* the limit, in memory. A scoped queue would lose items behind 200 out-of-scope rows.
- `:216`: submitter labels fall back to e-mail.
- `:259`: the badge is `listApprovals(...).length`.

**Pages.** `approvals/page.tsx:45` and `approvals/[id]/page.tsx:36` call `requireRole(DECIDER_ROLES)`. `approvals/data.ts:19` defines `DECIDER_ROLES` as mentor, observer and the admins. A `member` or `teacher` trainer is sent to `/forbidden`, although the proxy admits any login (`proxy.ts:93`).

**Badge.** `lib/chrome-counts.ts:87`: no badge unless the role decides something.

**Evidence.** `lib/documents.ts:217`: evidence is served to admins and the attempt's own participant only.

**Already in place.**
- Immutability (`_post/021`, `_post/022` DB-9).
- Unlimited resubmission after `changes_requested`.
- No self-review: `index.ts:130` (`own_request`) and SEC-3.
- Audit in the transaction: `auditInTransaction: true`.

**Participant-facing copy.** `i18n/locales/en/programmes.json:78`: "A programme administrator reviews it".

### 2.2 Change

**Schema: migration `packages/db/src/migrations/00NN_programme_staff_reviews.sql`**
```sql
-- spec 172 AP-E: a trainer or indigenous trainer reviews the assignment attempts of her
-- programme (or her cohort, when the role names one) only once an administrator ticks
-- "Reviews submissions" on that role. Default off: no existing role gains the right.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "programme_staff" ADD COLUMN "reviews_submissions" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "programme_staff" ADD CONSTRAINT "programme_staff_reviews_check"
  CHECK ("programme_staff"."reviews_submissions" = false OR "programme_staff"."staff_role" IN ('trainer', 'indigenous_trainer'));--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "programme_staff" WHERE "reviews_submissions") THEN
    RAISE EXCEPTION '[00NN] no programme role may review before an administrator says so';
  END IF;
END $$;
```
- **Cost.** `ADD COLUMN … DEFAULT false NOT NULL` is metadata-only (PostgreSQL 11 and later). The CHECK validates in a scan of `programme_staff` (tens of rows) under a brief ACCESS EXCLUSIVE lock, bounded by `lock_timeout`.
- **Expand-only.** varchar/boolean plus CHECK; no enum.
- **N-1 safety.** Older images insert without the column (default false) and ignore it on read.
- **Idempotency.** Numbered migrations run once (ledger). The self-check passes trivially on any database where nothing has set the flag.
- **Files to update with it.**
  - `packages/db/src/schema/training.ts`: `reviewsSubmissions: boolean("reviews_submissions").notNull().default(false)` and `check("programme_staff_reviews_check", …)`.
  - The drizzle `meta/00NN_snapshot.json` and `_journal.json`.
  - `packages/db/scripts/catalog-expected.json` (`--write-expected`; the numbered count +1).
  - `scripts/upgrade-check.sh origin/main` must pass.

**New file `apps/web/src/lib/programmes/review.ts`.** No `server-only`; `db` is a parameter, as in `lib/training/access.ts`.
```ts
/** Live trainer / indigenous-trainer roles of `userId` with Reviews submissions (AP-E); engagement never read. */
const reviewerRole = (userId: string) => and(eq(programmeStaff.userId, userId), eq(programmeStaff.reviewsSubmissions, true),
  inArray(programmeStaff.staffRole, ["trainer", "indigenous_trainer"]), roleLiveToday);

export async function isReviewer(db: DbOrTx, userId: string, opts: { lock?: boolean } = {}): Promise<boolean>
  // SELECT id … WHERE reviewerRole(userId) LIMIT 1 [FOR SHARE when opts.lock]

/** Subquery of assignment_submissions.id `userId` may review: not a draft; the enrolment in a programme
 *  (and the role's cohort, when it names one) where she holds a live reviewing role; never an attempt whose
 *  participant login or sender is hers. */
export function reviewableSubmissionIds(db: DbOrTx, userId: string)
  // s JOIN programme_enrolments e LEFT JOIN teachers t LEFT JOIN ascend_participants a
  // WHERE s.status <> 'draft' AND coalesce(a.user_id, t.user_id) IS DISTINCT FROM userId
  //   AND s.submitted_by_user_id IS DISTINCT FROM userId
  //   AND EXISTS (programme_staff p WHERE reviewerRole(userId) AND p.programme_id = e.programme_id
  //               AND (p.cohort_id IS NULL OR p.cohort_id = e.cohort_id))

export async function mayReviewSubmission(db: DbOrTx, userId: string, submissionId: string): Promise<boolean>
export async function reviewersOf(db: DbOrTx, submissionId: string): Promise<string[]>   // active logins, for notifications
```
- The reviewer's scope is the **enrolment's** programme and cohort. A programme-wide task is therefore reviewed per cohort by that cohort's trainers.
- `shortcut:` the subquery scans attempts with a correlated EXISTS. That is fine at thousands of attempts; add an index on `programme_enrolments(programme_id, cohort_id)` if the queue slows.

**`lib/approvals/types.ts`: two optional hooks**
```ts
/** Deciders beyond deciderRoles (AP-E): null when `actor` has no grant of her own for this kind of item, else the
 *  items she may decide as SQL on approvals.item_id. Applied in SQL before the queue's limit; the decision re-reads
 *  it inside its transaction with opts.lock, so a revoke and a decision serialise. */
scopeFor?(db: DbOrTx, actor: Actor, opts?: { lock?: boolean }): Promise<SQL | null>;
/** What a decider through scopeFor may decide, when narrower than `decisions`. */
scopedDecisions?: readonly ApprovalDecision[];
```

**`lib/approvals/index.ts`**
- Add `async function grantOf(db, handler, actor, opts?)`. It returns `"role"` when `hasAnyRole(actor.role, handler.deciderRoles)`, else `handler.scopeFor?.(…) ?? null`.
- `decidableTypes(db, actor)` becomes **async** and returns the types where `grantOf` is not null. Callers to update: `approvals/page.tsx:48`, `approvals/data.ts:55`, `lib/chrome-counts.ts:87`, and `listApprovals`. No test calls it.
- `listApprovals` (signature unchanged):
  - `where = and(status, self-filter, or(...types.map(t => grant[t] === "role" ? eq(itemType, t) : and(eq(itemType, t), grant[t]))))` **before** `.limit()`.
  - The in-memory `canDecide` (`:251`) runs only for `"role"` grants (teach-back mentors, unchanged).
  - When the actor has no `"role"` grant at all, the submitter and decider labels are `nullif(btrim(u.name), '')`, never an e-mail (SEC-5, plan E.5).
- `decideApproval`:
  - Replace `:127` with `grant = await grantOf(db, handler, actor)`; null returns `not_allowed`.
  - `canDecide` applies to role grants only.
  - The allowed decisions are `decisionsFor(type, grant === "role" ? "role" : "scope")`.
  - For a scope grant, inside the transaction and before the compare-and-set: `again = await handler.scopeFor(tx, actor, { lock: true })`. Then check `SELECT 1 FROM approvals WHERE id = row.id AND again`; if absent, return `not_allowed` (rollback, no write).
  - **Lock order.** The `programme_staff` row is taken FOR SHARE and then the `approvals` row by the update. A revoke takes `programme_staff` and then `session_staff`. No cycle.
- `decisionsFor(type, grant = "role")` returns `handler.scopedDecisions` for `"scope"`.
- `pendingApprovalCount`: unchanged; it now covers scoped types.

**`lib/approvals/handlers/assignment-submission.ts`**
- `scopeFor`: `isReviewer(db, actor.id, opts)` ? `inArray(approvals.itemId, reviewableSubmissionIds(db, actor.id))` : `null`.
- `scopedDecisions: ["approved", "changes_requested"]`. Rejecting stays an administrator's decision (section 6).
- `approverUserIds(db, itemId)`: active admins (the same query as `defaultApprovers`, inlined to avoid the registry/index import cycle) together with `reviewersOf(db, itemId)`, de-duplicated. The engine already excludes the sender (`index.ts:102`).
- Header comment updated to AP-E.

**`lib/approvals/account-requests.ts:487` (`approvalHistory`).** Add a parameter `labels: "nameOrEmail" | "name" = "nameOrEmail"` and use it at `:494` and `:496`.

**`app/(authenticated)/approvals/data.ts`**
- Delete `DECIDER_ROLES`.
- Add `requireDecider()`: session or `/login`, then `types = await decidableTypes(db, actor)`; empty redirects to `/forbidden`. Returns `{ session, actor, types, roleGrant }`.
- `openApproval`: uses `grantOf`. A scope grant needs `EXISTS(approval in scope)`, else null (the page answers 404). It passes `labels: "name"` to `approvalHistory` for scope-only viewers.

**`approvals/page.tsx` and `approvals/[id]/page.tsx`** (both differ on integration; port)
- Use `requireDecider()` and `decisionsFor(type, grant)`.
- Hide `recordHref` when it starts with `/admin/` and the viewer is not an admin.
- `[id]`: when `approval.itemType === "assignment_submission"`, render `<SubmissionDetail submissionId={approval.itemId} />` in a section headed `approvals.detail.attempt`. This is the trainer-safe view, visible exactly as `openApproval` allows.

**New `apps/web/src/components/programmes/SubmissionDetail.tsx` and `apps/web/src/lib/programmes/submission.ts`**
- `submission.ts` holds `submissionForReview(db, id)`, the query moved verbatim from `admin/programmes/submissions/[id]/page.tsx:32-71`.
- `SubmissionDetail` is a server component. It shows the instructions, the answer, the link, evidence links to `/api/documents/<fileId>`, and earlier attempts with their status and feedback. It uses `getTranslations("admin")` `submission.*` keys.
- The prop `earlierHref?` links earlier attempts on the admin page; without it they are plain text.
- `admin/programmes/submissions/[id]/page.tsx` keeps `requireRole(admin)` and its header, and renders the component.
- The participant's name is the only personal field shown: no school, phone or e-mail.

**`lib/documents.ts:217`.** Change to `hasAnyRole(actor.role, ADMIN_ROLES) || ownAttempt(…) || mayReviewSubmission(db, actor.id, evidence.submissionId)`. The view is audited as `document.viewed` before any byte is served (already `:241`). Consent files are untouched: the participant and admins only.

**`lib/chrome-counts.ts`**
- `loadApprovalsWaiting` uses `await decidableTypes(db, actor)`.
- When the login has no role grant (a member or teacher reviewer), the count is returned as `reviews` instead of `approvals`.
- `NAV_BADGE_MAP.training = (c) => c.reviews`. The Training item, which a reviewer always has (live programme role), carries the badge. Logins with an Approvals item keep it there.
- This needs no change to `config/nav.ts`, the shells, Sidebar or BottomTabs on either branch. The integration nav differs heavily, so this is deliberate.

**`app/(authenticated)/training/page.tsx`.** For `isReviewer`, a link at the top: `t("reviewsLink", { count })` to `/approvals?type=assignment_submission`. The count is `listApprovals(db, actor, { itemType: "assignment_submission" }).length`. This is the phone path, because tabs are unchanged.

**Admin entity `admin/entities/programme-staff.ts`**
- Add `reviewsSubmissions: z.boolean().default(false)` to `formSchema`, `formFields` and `displayColumns`.
- `validate`: when it touches `staffRole` or `reviewsSubmissions` with `reviewsSubmissions && !["trainer", "indigenous_trainer"].includes(staffRole)`, return `{ reviewsSubmissions: { key: "validation.staffReviewsRole" } }`.
- `admin/db-errors.ts`: `programme_staff_reviews_check: "dbError.staffReviewsRole"`.
- CSV import and export pick the field up through `formFields`.
- The grid and CSV write already audit in the transaction (`auditInTransaction: true`).

**i18n (en, hi, bo)**
- `adminData.json`
  - `entities.programme-staff.columns.reviewsSubmissions`: "Reviews submissions"
  - `entities.programme-staff.help.reviewsSubmissions`: "This trainer reviews the assignment attempts of the role's programme, or of its cohort when one is set"
  - `validation.staffReviewsRole`
  - `dbError.staffReviewsRole`
- `training.json`: `reviewsLink`: `"{count, plural, =0 {No submissions wait for your review} one {# submission waits for your review} other {# submissions wait for your review}}"`
- `approvals.json`: `detail.attempt` ("The attempt")
- `programmes.json:78` `review.yes`: "An administrator or your cohort's trainer reviews it"

**Seed (`packages/db/src/scripts/seed_demo.ts:216-225`).** The `role()` helper gains a `reviews` argument; `stanzin`'s ASCEND trainer role is seeded with `true`. Iqbal and Rinchen stay `false`, so the demo shows that the flag decides.

### 2.3 Authorization and privacy, all server-side

**Who may review an attempt.** A login with a live (`roleLiveToday`) `trainer` or `indigenous_trainer` role with `reviews_submissions`, in the enrolment's programme, with the role's cohort either NULL or the enrolment's.
- Never her own attempt (participant login or sender).
- Never a draft.
- Revoking or ending the role, or unticking the flag, removes the right on the next request. A decision in flight serialises with a concurrent revoke (FOR SHARE).
- Removing a session duty does not remove it: reviewing rests on the programme role, not on a session.
- Assistants, observers and support never review (CHECK plus validate).
- Engagement and designation are never read.

**Surfaces.** Queue, request page, decision action, badge, evidence route and notifications all derive from the one `reviewableSubmissionIds` predicate.

| Path | Closed by |
|---|---|
| `/approvals` and `/approvals/[id]` | `requireDecider` + `openApproval` scope |
| `decideAction` server action | `decideApproval` grant + re-check inside the transaction |
| `/admin/programmes/submissions/[id]` | Admin only, unchanged |
| `/api/documents/[id]` | `mayReviewSubmission` |
| Badge | `decidableTypes` |

**Privacy.** Reviewers see the participant's name, the task, the answer, the link, the files and earlier feedback. They never see e-mail, phone, school or consent. Submitter and decider labels are names only.

### 2.4 Tests

**New `tests/behaviour/approvals-trainer-review.test.ts`, with fixture `tests/behaviour/_review-world.ts`** (on `_admin-fixture.ts`: an ASCEND-like tracking programme, cohorts C1 and C2, participants, a reviewed task, trainers). Cases:
1. A C1 trainer with the flag sees C1's pending attempt in the queue, its request page with the attempt inline (no `/admin/` link) and the badge (`reviews` = 1). C2's attempt is a 404 and absent from the queue.
2. **Before the cap.** 205 out-of-scope pending attempts newer than the in-scope one; the trainer's queue still lists the in-scope one.
3. She requests changes (a comment is required), and the participant's next attempt is allowed. A second attempt is approved. `approval.decided` is written in the transaction with her `user_id`. The attempt is immutable afterwards (`_post/021`).
4. `rejected` gives `decision_not_allowed` for her; admins may still reject.
5. Self: her own attempt (she is also enrolled in C1) is not in her queue, and its decision gives `not_allowed` or `own_request`.
6. These get `/forbidden` on `/approvals` and `not_allowed` on decisions: flag off, an assistant role, a role with `valid_to` yesterday, a revoked role, a revoked certification under an indigenous trainer. Revoke between page and post refuses the post.
7. A programme-wide role (cohort NULL) sees C1 and C2.
8. A draft attempt is never visible.
9. On submit, notifications go to the in-scope trainer and the admins, not to the C2 trainer.
10. Queue and history labels for her show names; a submitter with no name shows the neutral word, never an e-mail.
11. **Race.** With two connections, a revoke and a decision serialise: either the decision commits first, or it is refused after the revoke.

**Behaviour tests to change**
- `tests/behaviour/approvals-queue.test.ts:215`: add a member reviewer to the "404 to anyone who may not decide it" matrix.
- `tests/behaviour/approvals-badge.test.ts:21`: a member reviewer gets `reviews`, not `approvals`.
- `tests/behaviour/documents-api.test.ts:219`: an in-scope reviewer reads submitted evidence (audited), but not a draft's, not another cohort's, and not after a revoke.
- `tests/behaviour/admin-programme-staff.test.ts`: the flag on a trainer saves (grid and CSV), is refused on an assistant in words (validate and the raw-SQL CHECK), and is audited.
- `tests/behaviour/admin-db-errors-training.test.ts`: `programme_staff_reviews_check` maps to a sentence in en, hi and bo.
- `tests/behaviour/catalog-check.test.ts`: regenerate the expected file.
- `tests/behaviour/programmes-assignments.test.ts:470`: the new `review.yes` wording in three languages.

**Governance**
- Extend `tests/governance/test_184_duties_decide_access.test.mjs`: `lib/programmes/review.ts` never reads `engagement` or `designation`.
- New rule in the same file: `approvals/page.tsx` and `approvals/[id]/page.tsx` do not call `requireRole(`.

**E2E (integration)**
- `02-permissions.spec.ts`: add `/approvals` with stanzin "shown"; deachen, karma, tashi and rinchen "forbidden".
- `03-ascend.spec.ts:191-275`: stanzin (not progadmin) requests changes on attempt 1 with a comment, and opens the evidence image. Superadmin approves attempt 2. Deachen's `/approvals` is forbidden.
- `06-phone-pages.spec.ts`: stanzin `/approvals` on a phone.

### 2.5 Risks, rollback

- After release, no trainer reviews until an admin ticks the flag. This is intended and goes in the release note.
- An image older than 00NN ignores the column: trainer reviews stop, admins continue, and no data is at risk.
- **Rollback floor.** Older images are fine, data-wise.
- BQ-20 (area C) turns a kept login into `member`. The reviewer grant does not depend on the system role, so it is unaffected.

---

## 3. F: trainer, assistant and volunteer scope; certification; RT-21; privacy

### 3.1 Current behaviour (evidence)

**Duties decide access, per request.**
- `lib/training/access.ts:68-78`: `roleLiveToday` covers revocation, dates and the indigenous trainer's certification live today.
- `:81-102`: `trainingContext`.
- `lib/guards.tsx:27-33`: `requireCapability` answers `notFound`.
- `/training` lists only her own duties (`training/page.tsx:33-50`).
- The observation form is the staffed observer's only (`training/observe/[sessionId]/page.tsx:49`).

**One staff projection.** `lib/programmes/visibility.ts:47-53`.
- Assistants see no consent; observers see the name only; support sees nothing.
- Phone, e-mail and the consent file are never in `ParticipantFacts` (`:10-13`).
- Sheets show names only, never the marker's e-mail (`loginLabel`, `:70-72`).

**Certification (BD-4, `_post/019`).**
- An indigenous-trainer role needs a certification live on `valid_from` (`:119-138`).
- A duty needs it live on the session date (`session_staff_problem`, `:63-93`).
- Revoking a certification revokes its roles, and through them removes duties from today on, keeping past ones (`certification_follow_up`, `:173-200`; `programme_staff_follow_up`, `:140-170`).
- Shortening `valid_until` ends roles at that date.
- Moving a session date that would invalidate a duty is refused (`rtt_session_keeps_staff`, `:221-240`).
- Natural expiry (no UPDATE) stops access through `roleLiveToday`. Future duties beyond `valid_until` cannot be created.
- Tests: `training-delivery-rules.test.ts:52,139,453`, `admin-certifications.test.ts:191`, `certification-revoke-locks.test.ts`.

**There is no "government teacher in Ladakh" warning anywhere.**
- `admin/entities/certifications.ts:30-42` validates the teacher only.
- `schools.management` exists (0046 `:22,29`), and `states` with Ladakh `code = 'LA'` (0048 `:121-122`).
- The registry has no non-blocking message mechanism: `AdminActionState` at `admin/data/[entity]/actions.ts:39-45`, rendered by `row-form.tsx:235-240`.

**RT-21: a member trainer has no RTT material.**
- `proxy.ts:81`: `/rtt` is LEGACY only.
- `app/api/media/pdf/[id]/route.ts:39` is LEGACY only.
- `lib/rtt/scope.ts:115`: DENY_ALL for non-staff non-teachers.
- The material is `rtt_modules`, `rtt_lessons` and `rtt_readings` (`schema/rtt.ts:87,159,172`).
- A fileKey-only reading has no viewer even for teachers (`rtt/subject/[id]/page.tsx:332-338`). So no PDF route is involved.

**Leaks to close.**
- The approvals labels' e-mail fallback (section 2).
- A reviewer reaching `/admin/...` links (section 2).

### 3.2 Change

**RT-21: new `app/(authenticated)/training/material/[sessionId]/page.tsx`**
- **Guard.** `requireCapability("material.read", id)` (trainer duty only; `notFound` otherwise; admins use `/rtt`). Then `duty.programmeId === RTT_PROGRAMME_ID`, else `notFound`.
- **Subject.** Load the session's `rtt_subject_id` and the subject with `active = true`, else `notFound` (a retired subject is hidden from non-admins, as in `rttScope`).
- **Content shown.**
  - Modules: when the session names `rtt_module_id`, that module only; else the subject's modules (`title`, `description`, `learningObjectives`).
  - Their lessons (`title`, `bodyMd` as plain pre-wrapped text, as the subject page does).
  - The subject's readings (title, and `externalUrl` as an external link).
- **Read-only.** No progress toggles, quizzes, SCORM, teach-back, uploads, teachers' progress or attendance.
- `/training`: link `t("materialLink")` for duties with `material.read` on RTT sessions. This page edit is sequenced after D's and before E's.
- `components/nav/Breadcrumbs.tsx`: add the route `/training/material/[sessionId]` and the segment `material`, with its `crumb.material` label (en, hi, bo).
- **i18n `training.json`:**
  - `materialLink` ("Session material")
  - `material.metaTitle`, `material.back`, `material.intro` ("The learning material of the session you teach. Read only.")
  - `material.modules`, `material.readings`, `material.empty`, `material.externalLink`
  - Reuse the `rtt.subject.*` labels where they already exist.

**Eligibility warning (AP-F; a notice, never a block)**
- `admin/types.ts`: a new optional hook.
  ```ts
  /** After a successful grid save: sentences that warn without refusing (AP-F eligibility). Not run by CSV. */
  notices?: (db: AdminDb, row: Record<string, unknown>) => Promise<AdminMessage[]>;
  ```
- `admin/data/[entity]/actions.ts`
  - `AdminActionState` gains `notices?: string[]`.
  - `createRowAction` and `updateRowAction` run `entity.notices?.(db, filled)` after commit, translate the messages with `adminMessage(t, m)`, and return `{ ok: true, notices }`.
  - A failed notice query is logged and dropped: a warning must never fail a save.
- `row-form.tsx:235-240`: under the success line, render `<ul role="status">` with the notices.
- `admin/entities/certifications.ts`: `notices: eligibilityNotice`.
  - For `kind = 'indigenous_trainer'` with `teacherId`: read teacher, school, zone, district, state.
  - Warn unless `teacher.active` and `schools.management = 'government'` and `states.code = 'LA'`.
  - Message `notice.certificationEligibility`, values `{ teacher }`: "{teacher} is not recorded as a government-school teacher in Ladakh (school type, place or status). The certification is saved; check eligibility." en/hi/bo, same argument.
- Certifications have no CSV import (`noImport`, `:55`), and every indigenous-trainer role rests on one. So the warning is always shown at the point of decision. `programme-staff` needs no copy of it.

**Privacy (summary of where it is enforced)**
- Sheets use `projectParticipant` (unchanged).
- Reviewers get names-only labels, `SubmissionDetail` (name only), and evidence only for in-scope, non-draft attempts. Consent files remain the participant's and admins' only (`lib/documents.ts:191-209`, unchanged).
- Drafts are excluded by `reviewableSubmissionIds`.
- Material: the staffed session's subject only.

### 3.3 Authorization and bypass routes

- **New page.** `/training/material/[id]`: proxy `/training` is loggedIn; the page applies `requireCapability`. There is no API route. Readings are external links; PDFs stay LEGACY (`/api/media/pdf`).
- **No change to `/rtt` or `rttScope`.** RT-21 does not give unrestricted teacher content.
- **Volunteers.** The duty's capabilities only. A support volunteer still sees the session list alone.

### 3.4 Tests

**New `tests/behaviour/training-material.test.ts`** (uses `_rtt-world.ts`)
1. A member RTT trainer staffed on session S sees S's subject modules, lessons and readings. With `rtt_module_id` set, only that module.
2. `notFound` for:
   - another session's material;
   - an assistant or observer duty;
   - a non-RTT (cohort) session;
   - a retired subject;
   - after the duty is removed;
   - after the role is revoked.
3. `/rtt` still redirects her to `/forbidden` (proxy matrix unchanged), and `rttScope` is still DENY_ALL for a member.
4. The page renders in en, hi and bo.

**Behaviour tests to change**
- `tests/behaviour/admin-certifications.test.ts:101`
  - A certification for a teacher at a private school, an unknown school type, or outside Ladakh is saved and returns one notice, in en, hi and bo.
  - A government Ladakh teacher returns none.
  - A failing notice query still saves.
- `tests/behaviour/training-access.test.ts`
  - Natural expiry: a certification with `valid_until` yesterday (no UPDATE) means `trainingContext` holds no role or duty.
  - Staffing a session dated after `valid_until` is refused (`session_staff_consistent`).
  - The material capability belongs to the trainer duty only.
- `tests/behaviour/training-workspace.test.ts`: the material link appears for an RTT trainer only.
- `tests/behaviour/breadcrumbs.test.ts`: covers the new route automatically.

**E2E (integration)**
- `04-rtt.spec.ts`: rinchen opens **Session material** for Reading comprehension and sees its modules.
- `02-permissions.spec.ts`: karma (observer) gets "not_found" on `/training/material/<id>`.

### 3.5 Risks

- The warning needs `schools.management`, which admins fill in (TP-07). Until then most teachers show the "school type unknown" notice. This is intended; it is a warning.
- RT-21 shows lesson text verbatim (`bodyMd`), as teachers see it. No new exposure beyond the subject.

---

## 4. Admin correction route: the Programme enrolments Status column

### 4.1 Current behaviour (evidence)

- `admin/entities/programme-enrolments.ts:30-31`: "The Status column stays the admin's way to correct an outcome, her own included". `release-readiness.md:67` says the same.
- `validate` (`enrolmentRules`, `:40-107`) has no actor: `admin/types.ts:146-151`.
- `entityRowProblems` is at `admin/access.ts:112-125`.
- Callers: grid create `actions.ts:249`, grid update `:355`, CSV `csv.ts:471`.
- `writeStamp` (`:174-179`) records who changed the status.
- No reason is required: `statusReason` is optional (`:159`).
- `recordCompletion` refuses one's own enrolment (`lib/programmes/completion.ts:96`). It requires a reason only for `not_completed` (`:86`); that belongs to area J.

### 4.2 Change

- `admin/types.ts`: `validate?: (db, row, before?, memo?, actor?: { id: string }) => …`.
- `admin/access.ts`: `entityRowProblems(entity, row, before, conn, memo, actorId: string)`. The new parameter is **required**, so a caller cannot forget it. It passes `{ id: actorId }`.
- **Call sites.**
  - `actions.ts:249` and `:355`: `session.user.id`.
  - `csv.ts:471`: the importer's `session.user.id` (from `:291`), threaded into the validation loop.
- `programme-enrolments.ts` `enrolmentRules` gains:
  ```ts
  const OUTCOMES = ["completed", "not_completed"];
  const moves = !before || before.status !== status;
  // AP-J / SEC-7: nobody sets the status of her own enrolment; another admin does.
  if (moves && actor && (before || !OPEN.includes(String(status)))) {
    const logins = await personLogins(db, [row, before]);   // teachers.user_id / ascend_participants.user_id of either person
    if (logins.includes(actor.id)) problems.status = { key: "validation.enrolmentOwnStatus" };
  }
  // A recorded outcome, or a correction of one, says why: a reason typed for this change.
  if (moves && (OUTCOMES.includes(String(status)) || OUTCOMES.includes(String(before?.status)))) {
    const reason = typeof row.statusReason === "string" ? row.statusReason.trim() : "";
    if (!reason || reason === (before?.statusReason ?? "")) problems.statusReason = { key: "validation.enrolmentOutcomeReason" };
  }
  ```
  - Enrolling oneself as `active` or `paused` stays allowed.
  - Withdrawal reasons stay optional (not in scope).
  - Update the header comment, and the "her own included" sentence in `release-readiness.md`.
- **i18n `adminData.json` (en, hi, bo).**
  - `validation.enrolmentOwnStatus`: "This is your own enrolment: another administrator changes its status."
  - `validation.enrolmentOutcomeReason`: "Write the reason for this outcome (or for correcting it) in Reason."
- **Audit.** Already in the transaction with the diff (`auditInTransaction: true`). The diff includes `status` and `statusReason`.

### 4.3 Bypass routes

| Path | After |
|---|---|
| Grid create | `validate` with the actor |
| Grid update | `validate` with the actor, inside the locked transaction |
| CSV create and update | `validate` with the actor |
| `recordCompletion` | Already refuses own (`:96`) |
| Raw SQL | Out of the app's scope; operations only |

**DB trigger considered and rejected.** One could read `app.actor_id` (set by `actorTransaction`). Authorization lives in the app layer (ADR-24), and the automatic-completion writer of area J has no actor.

### 4.4 Tests

`tests/behaviour/admin-programme-enrolments.test.ts`, new test "AP-J: an administrator never sets her own enrolment's status; a recorded or corrected outcome needs a fresh reason".
- An admin whose login is the participant (ASCEND) or the teacher (RTT):
  - grid update to `completed`, refused on Status;
  - `paused` to `withdrawn`, refused;
  - a CSV row doing the same, refused per line;
  - creating her own enrolment as `completed`, refused;
  - creating it as `active`, allowed.
- Another admin: `completed` with no reason, refused on Reason. The same reason as the stored one, refused. A new reason, saved and audited with the diff.
- `completed` to `active` without a new reason: refused.
- All sentences in en, hi and bo.
- Existing tests are unaffected: they set closed statuses through `f.row` (raw), and their grid edits change no status into or out of an outcome (`:333`, `:348` are withdrawals).

---

## 5. Migration list

| File | Kind | What | Lock | Backfill | Rollback floor |
|---|---|---|---|---|---|
| `packages/db/src/migrations/00NN_programme_staff_reviews.sql` (+ `meta/00NN_snapshot.json`, `_journal.json`) | Numbered, one transaction | `programme_staff.reviews_submissions boolean NOT NULL DEFAULT false`; CHECK `programme_staff_reviews_check`; self-check DO block | `SET LOCAL lock_timeout='5s'`; metadata-only ADD COLUMN; CHECK scan of a tens-of-rows table | None (no role gains the right) | None: older images ignore the column |

- **No `_post` file.** No trigger is needed; the CHECK is declarative.
- **Number.** Assigned at merge, after area A's and the other areas' numbered files.
- **Catalog and upgrade.** Run `catalog-check.ts --write-expected` after the merge order is final. `scripts/upgrade-check.sh origin/main` must pass.
- **Production-like rehearsal.** Restore a dump and migrate. Check that `SELECT count(*) FROM programme_staff WHERE reviews_submissions` is 0, the catalog check passes, and the column default is false.

---

## 6. Decisions taken where the requirement leaves room (conservative)

1. **Reviewing needs an explicit per-role flag, default off.**
   - The alternative: every live trainer of the programme or cohort reviews.
   - Rejected because an RTT programme-wide trainer (cohort NULL, such as the seeded Iqbal) would silently gain every RTT teacher's assignments.
   - The owner can switch to "flag implied" by removing one condition.
2. **Trainers approve or request changes; rejecting stays an administrator's decision** (`scopedDecisions`). AP-E names approve and changes requested only, and rejection is final for the participant.
3. **Reviewer scope is the enrolment's programme and cohort**, not the session staffing. A role with cohort NULL means the whole programme (BQ-14). Session duties do not grant reviewing.
4. **Assistants read attendance** with the assistant projection (no consent status). Observers and support do not read attendance. A volunteer gets the duty's rights exactly (BQ-13).
5. **The read-only sheet hides the viewer's own row**, as the editable one does. This is consistent and keeps tests simple. Her own mark is on her own pages.
6. **The attendance save action answers `/forbidden` to non-admins** (`requireRole`). The page still answers `notFound` for logins without a duty, as it does today.
7. **Nav.** The badge goes on the existing Training item. There is no new Approvals menu item for member or teacher reviewers (no shell or nav change on either branch). The phone path is the link on `/training`. `shortcut:` add an Approvals item through `NavContext` if trainers miss it.
8. **RT-21 is a separate read-only page**, not access to `/rtt/subject/[id]`. That page carries teacher actions, quizzes, SCORM and teach-back. The page is for the `trainer` duty only, and narrows to the session's module when one is set. Viewing it is not audited: RTT text, no personal data.
9. **The eligibility warning appears at the certification save only.** Certifications have no CSV import and every indigenous-trainer role rests on one. It is a notice, never a validation error.
10. **Self-status rule.** An admin may not change her own enrolment's status in any direction, nor create it closed. A move into, out of or between `completed` and `not_completed` needs a newly typed reason. Withdrawal reasons stay optional.
11. **Audit attendance per row** (`changes` from and to), inside the transaction. "Audited" must say who changed which mark from what.
12. **No database trigger enforces attendance authorship.** The app layer, a governance rule and behaviour tests are enough (ADR-24). Existing trainer-made marks stay valid history.

---

## 7. Task breakdown

**Rules**
- Each task owns its files. A file in two tasks is strictly sequenced; the arrow gives the order.
- Locale JSON files count as files.
- Cross-area dependencies are marked ⚠.
- Branch: tasks run on `feat/programme-foundation`. T2-10 and T2-11 port to integration.

| Task | Model | Owns (files) | Depends on | Acceptance |
|---|---|---|---|---|
| **T2-01** Migration and schema: reviewer flag | **Opus** | `packages/db/src/migrations/00NN_programme_staff_reviews.sql`, `migrations/meta/00NN_snapshot.json`, `meta/_journal.json`, `packages/db/src/schema/training.ts`, `packages/db/scripts/catalog-expected.json`, `apps/web/src/admin/db-errors.ts`, `i18n/locales/{en,hi,bo}/adminData.json` (`dbError.staffReviewsRole` only) | ⚠ the merge order of numbered migrations with areas A, G, H, I and J | Fresh migrate twice (the second applies nothing); `upgrade-check.sh origin/main` PASS; catalog check matches; `admin-db-errors-training` case; governance `test_182` |
| **T2-02** Attendance admin-only (D) | **Opus** | `lib/training/access.ts`, `lib/guards.tsx`, `app/(authenticated)/attendance/[rttSessionId]/actions.ts`, `.../page.tsx`, `lib/rtt/attendance.ts`, `lib/training/attendance.ts`, `admin/entities/rtt-attendance.ts`, `app/(authenticated)/training/page.tsx` (1st), `i18n/{en,hi,bo}/training.json` (1st), `i18n/{en,hi,bo}/rtt.json`, `docs/audit-actions.md`, `tests/behaviour/rtt-attendance-marking.test.ts`, `cohort-attendance.test.ts`, `training-access.test.ts` (1st), `training-workspace.test.ts` (1st), `tests/governance/test_186_attendance_admin_only.test.mjs` | ⚠ BQ-20 merge into feat (area C edits `lib/training/access.ts`); none in this area | Every listed test green; typecheck shows no `attendance.mark` left; mark and audit commit together |
| **T2-03** Approvals scope engine (E core) | **Opus** | `lib/programmes/review.ts` (new), `lib/approvals/types.ts`, `lib/approvals/index.ts`, `lib/approvals/handlers/assignment-submission.ts`, `lib/approvals/account-requests.ts` (`approvalHistory` label only), `lib/chrome-counts.ts`, `lib/documents.ts` (evidence branch only), `tests/behaviour/_review-world.ts` (new), `tests/behaviour/approvals-trainer-review.test.ts` (new), `approvals-badge.test.ts`, `documents-api.test.ts`, `tests/governance/test_184_duties_decide_access.test.mjs` | T2-01, T2-02 (`roleLiveToday` export); ⚠ area G edits `lib/documents.ts` (consent): sequence or merge | Cases 1-11 green, including the 205-row cap test and the revoke race; existing approvals, teach-back and observation-signoff suites unchanged and green |
| **T2-04** Approvals pages and trainer-safe attempt view | Sonnet | `app/(authenticated)/approvals/data.ts`, `approvals/page.tsx`, `approvals/[id]/page.tsx`, `components/programmes/SubmissionDetail.tsx` (new), `lib/programmes/submission.ts` (new), `app/(authenticated)/admin/programmes/submissions/[id]/page.tsx`, `i18n/{en,hi,bo}/approvals.json`, `i18n/{en,hi,bo}/programmes.json` (`review.yes`), `tests/behaviour/approvals-queue.test.ts`, `programmes-assignments.test.ts` (wording) | T2-03 | A member reviewer opens `/approvals` and `/approvals/[id]` with the attempt inline and no `/admin` link; out of scope gets 404; non-deciders get `/forbidden`; admin submission page renders the same; en/hi/bo |
| **T2-05** Programme-staff "Reviews submissions" field | Sonnet | `admin/entities/programme-staff.ts`, `i18n/{en,hi,bo}/adminData.json` (2nd: column, help, `validation.staffReviewsRole`), `tests/behaviour/admin-programme-staff.test.ts` | T2-01 → (adminData after T2-01) | Grid and CSV set the flag on a trainer; refused on an assistant in words; audited in the transaction |
| **T2-06** RT-21 session material | Sonnet | `app/(authenticated)/training/material/[sessionId]/page.tsx` (new), `components/nav/Breadcrumbs.tsx`, crumb label files (`i18n/{en,hi,bo}/<crumb namespace>.json`), `app/(authenticated)/training/page.tsx` (2nd: material link), `i18n/{en,hi,bo}/training.json` (2nd), `tests/behaviour/training-material.test.ts` (new), `training-workspace.test.ts` (2nd), `training-access.test.ts` (2nd: natural expiry, material capability) | T2-02 | Section 3.4 cases green; breadcrumbs test green |
| **T2-07** Registry: actor-aware validate, notices, the self-status rule | **Opus** | `admin/types.ts`, `admin/access.ts`, `app/(authenticated)/admin/data/[entity]/actions.ts`, `.../csv.ts`, `.../row-form.tsx`, `admin/entities/programme-enrolments.ts`, `i18n/{en,hi,bo}/adminData.json` (3rd: `validation.enrolment*`), `tests/behaviour/admin-programme-enrolments.test.ts`, `specs/172-programme-foundation/release-readiness.md` (the SEC-7 sentence) | T2-05 (adminData order); ⚠ area I (bulk onboarding) and area J (completion) touch `csv.ts`, `programme-enrolments.ts` and `completion.ts`: land T2-07 first, or agree the order | Section 4.4 green; every existing `admin-*` suite green (the signature change compiles everywhere) |
| **T2-08** Certification eligibility notice | Sonnet | `admin/entities/certifications.ts`, `i18n/{en,hi,bo}/adminData.json` (4th: `notice.certificationEligibility`), `tests/behaviour/admin-certifications.test.ts` | T2-07 | Notice shown for non-government, non-Ladakh or unknown; none for an eligible teacher; a save never fails because of the notice |
| **T2-09** Reviews link on `/training` | Sonnet | `app/(authenticated)/training/page.tsx` (3rd), `i18n/{en,hi,bo}/training.json` (3rd: `reviewsLink`), `training-workspace.test.ts` (3rd) | T2-03, T2-06 | A reviewer sees "N submissions wait for your review" linking to the queue; nobody else sees it |
| **T2-10** Port to integration (code) | Sonnet | On `integration/redesign-programmes`: merge feat; resolve `approvals/page.tsx`, `approvals/[id]/page.tsx`, `decision-form.tsx`, `lib/training/access.ts`, `training-access.test.ts`, `training-workspace.test.ts`; own `dashboard/programme-todos.ts`, `i18n/{en,hi,bo}/home.json` (`todos.markAttendance`), `tests/behaviour/dashboard-programmes.test.ts` | T2-02 to T2-09 merged into feat; ⚠ area L (dashboard) touches `programme-todos.ts` and `home.json`: sequence | All integration behaviour suites green; `ui-redesign-nav` unchanged |
| **T2-11** E2E, seed and demo docs | Sonnet | `packages/db/src/scripts/seed_demo.ts` (stanzin's reviewer flag; journeys text for stanzin, deachen, rinchen), `tests/e2e/02-permissions.spec.ts`, `03-ascend.spec.ts`, `04-rtt.spec.ts`, `05-admin.spec.ts`, `06-phone-pages.spec.ts`, `docs/demo/DEMO-SCRIPT.md` (sections 3, 4, 6), `docs/demo/RUNBOOK.md` (`:99-101`) | T2-10; ⚠ other areas' seed edits (A: RTT enrolment backfill): sequence `seed_demo.ts` | 94+ E2E tests pass twice from a fresh `scripts/demo/up.sh --reset` on integration |
| **T2-12** Spec docs | Sonnet | `specs/172-programme-foundation/tasks.md` (RT-17, RT-21, AS-13 rows), `readiness-report.md`, `test-evidence.md` | T2-11 | Ledger rows name commits and tests |

**Opus tasks.** T2-01 (migration), T2-02 (authorization of attendance writes), T2-03 (approvals authorization, a lock-ordered re-check, privacy), T2-07 (a registry signature change across grid and CSV, and a self-review rule).

**Sonnet tasks.** T2-04, T2-05, T2-06, T2-08, T2-09, T2-10, T2-11, T2-12.

**Critical path.** BQ-20 merge (area C) → T2-01 → T2-02 → T2-03 → T2-04 / T2-09. In parallel: T2-05 → T2-07 → T2-08, and T2-06 after T2-02. Then T2-10 → T2-11 → T2-12.

---

## 8. Pages that differ on the integration branch and must be changed there

| File | Why it differs | What to do there |
|---|---|---|
| `app/(authenticated)/approvals/page.tsx`, `approvals/[id]/page.tsx`, `approvals/decision-form.tsx` | Redesigned styling | Same logic edits (`requireDecider`, `decisionsFor(type, grant)`, `recordHref` hiding, inline `SubmissionDetail`); keep the integration markup |
| `lib/training/access.ts` | `TrainingContext.rtt` | Keep `rtt`; apply the capability and `roleLiveToday` export edits |
| `app/(authenticated)/dashboard/programme-todos.ts`, `home.json`, `dashboard-programmes.test.ts` | Integration only | Remove the marking todos |
| `tests/behaviour/training-access.test.ts`, `training-workspace.test.ts` | Integration variants | Merge both edits |
| `tests/e2e/03-06` | Integration only | T2-11 |

**Unchanged on both branches, by design:** `config/nav.ts`, `components/nav/*`, `components/shells/*`, `layout.tsx` and `menu/page.tsx`. The badge rides on the existing Training item.

---

## 9. Not done in this area (named)

- **A trainers' cohort roster page** (BQ-14 projection). Not asked for; staff see people per session on the read-only sheet.
- **Admin Home reminders for unmarked sessions.** Area L.
- **An Approvals menu item for member reviewers** (decision 7).
- **`recordCompletion` requiring a reason for `completed`.** Area J. The grid rule here already requires one.
- **Programme-scoped programme admins** (BQ-29). Still open; admins stay global.
