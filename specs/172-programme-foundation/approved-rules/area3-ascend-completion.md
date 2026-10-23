# Area 3: ASCEND records, onboarding and completion (G retention, H, I, J, K, L)

Read on `feat/programme-foundation` (HEAD 6af2239, which is c95b60a plus the owner's AP-A..AP-M rows in `decisions.md`), `integration/redesign-programmes` (acf44b8), and the sibling design `area2-delivery-reviews.md` (whose T2-07 already owns the grid Status-column self-rule; this design defers to it). Paths are relative to `apps/web/src/` unless they start with `packages/`, `tests/`, `docs/`, `specs/` or `scripts/`.

## 0. Summary

| Req | What changes | Where the rule lives |
|---|---|---|
| G | Consent originals get a computed retention date (90 days after the last enrolment in scope closes), a dry-run report page, and a gated bulk deletion. Deletion removes the stored file, its original filename and the review note. It keeps the consent row, its status and its verification fields. The gate is the env var `CONSENT_ORIGINAL_DELETION=enabled`, off by default. Only a super admin can delete, with a confirmation. No worker or cron runs it | `lib/consent-retention.ts` (new), page `/admin/programmes/consent/retention` |
| H | `ascend_participants.designation varchar(120)` is free text, backfilled from `designations.label`. `designation_id` and the `designations` table stay, expand-only and unused. The designations grid goes. Participants edit their own designation on `/programmes/profile` | migration 0051 + `_post/023`; entity and readers |
| I | `/admin/programmes/onboarding` takes a CSV of people for one cohort of a tracking programme. Each row is matched by e-mail, then by name and phone; ambiguity is refused. The page creates or links the login, creates or reuses the profile, and enrols. It returns a per-row report and audits every row. Re-uploading is idempotent. New logins get a random password that nobody ever sees, with `must_change_password` set. Activation is the existing "Set password" at handover | `lib/programmes/onboarding.ts`, `lib/accounts.ts` (both new) |
| J | `completion_rules` (one per programme or cohort, inactive by default, 80% default, closing or "cycle"). `completion_rule_items` (explicit phases, tasks and sessions). `enrolment_completions` (auto or admin, lapsed, revoked; one live per enrolment and rule). One SQL function decides "met"; deferred constraint triggers apply it; a nightly sweep is the backstop. The admin override needs a reason. Administrators' own enrolments are never auto-completed. The grid self-rule is area 2's T2-07 | migration 0052 + `_post/024`; `lib/programmes/completion.ts` |
| K | The participant's consent block renders in English whatever the UI language (`lang="en"`). The hi/bo keys stay but are not rendered there. No translated legal text is added | `app/(authenticated)/programmes/page.tsx` |
| L | Every new figure comes from the one SQL function. Fix on integration: the Home panel's "consent waiting" missed general consents. Add a cross-surface reconciliation test covering transfers, withdrawals, role changes and completion revocation | `lib/programmes/panel.ts` (integration only) |

**Migrations (numbers assigned at merge, after areas A and 2):**
- `0051_ascend_records.sql`, then `_post/023_designation_text.sql`;
- `0052_completion_rules.sql`, then `_post/024_completion_rules.sql`.
- No enum change; varchar + CHECK only.

---

## 1. G: consent retention (metadata, expiry, dry run, safe deletion, audit, legal gate)

### 1.1 Current behaviour (evidence)

- **Storage and reads.**
  - Consent forms are stored in the private `documents` bucket and served only by `/api/documents/[id]` (`lib/documents.ts:1-16`, `:184-253`).
  - The consent branch of `resolveDocument` (`:192-209`) treats only `status = 'erased'` as gone (`erased: consent.status === "erased"`, `:205`). It never reads `files.deleted_at`.
- **Erasure today.** Erasure is one form at a time, by a super admin, in `changeConsent(..., "erased")` (`lib/documents.ts:311-390`).
  - The status becomes `erased`, `files.deleted_at` is set and `consent.erased` is audited.
  - The object is removed after the commit (`:384-388`).
  - The page action needs `confirm=yes` (`admin/programmes/consent/actions.ts:23`).
- **Retention.** No retention rule exists. `docs/operations.md:240-250` (the erasure runbook) says: "How long consent forms are kept ... are not decided yet ... Until then nothing is erased automatically."
- **The DR mirror.** `scripts/backup.sh` mirrors buckets with `rclone copy`, which never deletes (`docs/operations.md:248`).
- **The nightly worker job.** It deletes notifications, rate limits and gate grants only: `packages/db/src/scripts/retention.ts:1-13` and `apps/worker/src/index.ts:149-166`, enqueued by `scheduleDailyWork` (`:411-427`). It never touches consent.
- **Consent state everywhere** comes from `progress.ts consents()` (`lib/programmes/progress.ts:222-242`), over statuses `received`, `verified` and `rejected`. The admin participant page (`admin/programmes/participants/[id]/page.tsx:167-173`) and Home (`dashboard/programme-todos.ts:73-78`, integration) read it too.
- **No grid entity exists for `consent_documents`** (`admin/registry.ts`), so there is no grid or CSV route to it.
- **The approved decision is AP-G** (`decisions.md`): the original is deleted 90 days after participation ends, and only essential administrative information is kept. **Legal gate:** automatic or bulk deletion stays disabled until GML's policy and a legal/privacy review approve it.

### 1.2 Change

**Schema (migration 0051, with H).**
```sql
ALTER TABLE "consent_documents" ADD COLUMN "original_deleted_at" timestamp with time zone;
ALTER TABLE "consent_documents" ADD COLUMN "original_deleted_by_user_id" uuid;
ALTER TABLE "consent_documents" ADD CONSTRAINT "consent_documents_original_deleted_by_user_id_users_id_fk"
  FOREIGN KEY ("original_deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null;
```
- **No stored due date.** It would drift whenever an enrolment changes. The date is computed on read (below).
- **No backfill.**
- **Drizzle:** `packages/db/src/schema/ascend.ts` adds `originalDeletedAt` and `originalDeletedByUserId` to `consentDocuments`.

**Expiry calculation** (`lib/consent-retention.ts`, new, `server-only`, `db` as a parameter like `progress.ts`).
```ts
export const CONSENT_RETENTION_DAYS = 90; // AP-G target; one constant
export type RetentionState = "due" | "not_yet" | "participating" | "never_enrolled";
export async function consentRetention(db: Db, today: string /* IST yyyy-mm-dd */, filter?: { consentIds?: string[] }): Promise<RetentionRow[]>
```
The SQL holds the whole rule in one place:
```sql
SELECT c.id, c.participant_id, ap.full_name, c.programme_id, pr.name AS programme, c.status, c.file_id,
       x.n, x.open, x.ended_on,
       (x.ended_on + ${days}) AS delete_after,
       CASE WHEN x.open > 0 THEN 'participating'
            WHEN x.n = 0     THEN 'never_enrolled'
            WHEN x.ended_on + ${days} <= ${today}::date THEN 'due'
            ELSE 'not_yet' END AS state
  FROM consent_documents c
  JOIN ascend_participants ap ON ap.id = c.participant_id
  LEFT JOIN programmes pr ON pr.id = c.programme_id
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS n,
           count(*) FILTER (WHERE e.status IN ('active','paused'))::int AS open,
           max(e.ended_on) AS ended_on
      FROM programme_enrolments e
     WHERE e.ascend_participant_id = c.participant_id
       AND (c.programme_id IS NULL OR e.programme_id = c.programme_id)) x
 WHERE c.status <> 'erased' AND c.original_deleted_at IS NULL
 ORDER BY state, delete_after, ap.full_name
```

| Situation | Answer |
|---|---|
| Any enrolment of the scope open (`active`, `paused`) | `participating`: the original is kept while she takes part |
| All closed (`completed`, `not_completed`, `withdrawn`) | Due on `max(ended_on) + 90` |
| Re-enrolled later | Open again, so not due (the clock restarts at the next closure) |
| A programme consent | Scope = her enrolments in that programme |
| A general consent (`programme_id IS NULL`) | Scope = all her enrolments |
| Never enrolled in the scope | `never_enrolled`: never due; reported for a person to decide |
| Superseded, rejected or withdrawn rows | Same rule: they are originals too |
| Already erased or deleted | Excluded |

**Gate** (in the same file):
```ts
/** AP-G legal gate. IT sets CONSENT_ORIGINAL_DELETION=enabled only after GML's written legal/privacy approval. Anything else is off. */
export function originalDeletionEnabled(): boolean {
  return process.env.CONSENT_ORIGINAL_DELETION === "enabled";
}
```
- It is deliberately not a `system_settings` knob, because an admin could flip that in the UI.
- It is documented, commented out, in `.env.example`.
- `docker-compose.yml` passes it through as `CONSENT_ORIGINAL_DELETION: ${CONSENT_ORIGINAL_DELETION:-}`.
- `README-deploy.md` has one paragraph: "do not set until ...".

**Safe deletion** (in the same file):
```ts
export async function deleteDueOriginals(db: Db, actor: Actor, consentIds: string[], today: string):
  Promise<{ ok: true; deleted: string[]; skipped: string[] } | { ok: false; error: "forbidden" | "gate_closed" | "none" }>
```
1. Refuse unless `actor.role === "super_admin"` and `originalDeletionEnabled()`. Both are checked again here, not only on the page.
2. Take at most 100 ids per call. Ids come from the dry run the actor saw; nothing is computed fresh and deleted unseen.
3. Open one transaction.
   - **Lock order: participant, then consent.** `SELECT ... FROM ascend_participants WHERE id IN (participants of the ids) ORDER BY id FOR UPDATE`. A concurrent enrolment insert takes `KEY SHARE` on that row through its FK, so a re-enrolment racing the deletion waits for it, then proceeds. Then `SELECT ... FROM consent_documents WHERE id = ANY($1) ORDER BY id FOR UPDATE`.
   - **Re-check:** re-run `consentRetention(tx, today, { consentIds })`. Only rows whose state is still `due` go ahead; the rest are `skipped`.
   - **For each due row:**
     - `UPDATE consent_documents SET original_deleted_at = now(), original_deleted_by_user_id = actor, review_note = NULL, updated_at = now()`. The status is unchanged.
     - `UPDATE files SET deleted_at = now(), original_filename = NULL WHERE id = file_id RETURNING object_key`.
     - `recordAuditTx(tx, { action: "consent.original_deleted", entityType: "consent_document", entityId, metadata: { participantId, programmeId, status, participationEndedOn, deleteAfter, policyDays: 90, objectKey } })`.
     - The object key is for the DR runbook. It holds only uuids.
   - Write one summary `recordAuditTx(tx, { action: "consent.retention_run", metadata: { requested, deleted, skipped } })`.
4. After the commit, call `storage.remove(BUCKETS.documents, keys)`. A failure is logged as `consent <id> original deleted but its object was not removed; see the retention runbook`, as `changeConsent` does at `:385-387`. The row already answers 410.

**What is kept** (AP-G "essential administrative information"):
- the participant's profile (name, school or zone, place) and her enrolments (programme, cohort);
- the consent row's `status`, `reviewed_at`, `reviewed_by_user_id`, `uploaded_by_user_id`, `programme_id`, `created_at`;
- the file's checksum, size and type, with no name and no bytes.

Because the status is kept, `consents()`, the cohort page, the reports, Home and the participant to-dos read the same before and after (L).

**Reads of a deleted original.** In `lib/documents.ts`, `resolveDocument`'s consent branch selects `consentDocuments.originalDeletedAt` and sets `erased: consent.status === "erased" || consent.originalDeletedAt !== null`, so the route answers 410. This is one select field and one condition.

**UI.**
- **New page: `admin/programmes/consent/retention/page.tsx`.**
  - `requireRole(["programme_admin","super_admin"])`.
  - It is the dry-run report: counts by state, then a table with participant, programme (or "General"), status, "participation ended", "delete after" and state.
  - With the gate off, it shows the sentence `consent.retention.gateOff` and no button, for everyone.
  - With the gate on and a super admin viewing, it shows a form with a hidden `consentId` for each due row on the page, a confirmation checkbox and a "Delete N originals" button.
  - The page is read-only for programme admins. Viewing it is not audited: names and dates, no file contents. It takes the same exposure as the consent queue page, which is not audited either.
- **New action: `admin/programmes/consent/retention/actions.ts` `deleteOriginalsAction`.**
  - Calls `requireRole(["super_admin"])`.
  - Answers `?error=confirm` unless the box is ticked.
  - Calls `deleteDueOriginals`, then redirects with a fixed code: `done=deleted` (count), `error=gate_closed|forbidden|none`.
- **`admin/programmes/consent/page.tsx`:**
  - a link "Retention" in the header;
  - for a row with `originalDeletedAt`, no "Open" link (`:73-77` today) and a chip "Original deleted on {date}".
- **The participant's `/programmes` consent block** shows "The original form was deleted on {date} ...". This is task T3-08, which owns that page.

**Runbook (`docs/operations.md`, after the erasure section).** A section "Consent retention (AP-G)" covers:
- the policy;
- that the gate is off and how IT turns it on, only with GML's written approval named in the change request;
- the dry-run page;
- the DR step. Each `consent.original_deleted` audit row carries `objectKey`. Delete `storage/documents/<key>` from the DR bucket:
  ```sql
  SELECT metadata->>'objectKey' FROM audit_log
   WHERE action = 'consent.original_deleted' AND created_at > '<date of the run>';
  ```
- that nothing runs on a schedule. Wiring a schedule is a code change, not a setting.

`docs/audit-actions.md` gets rows for `consent.original_deleted` and `consent.retention_run`.

### 1.3 Authorization, privacy and bypass routes

| Route | Rule |
|---|---|
| Retention page (GET) | `/admin` proxy prefix plus `requireRole([programme_admin, super_admin])` on the page itself (test_172 style) |
| `deleteOriginalsAction` | `requireRole(["super_admin"])`, then the lib checks role and gate again |
| `/api/documents/[id]` | 410 for a deleted original (lib) |
| Grid or CSV | None: `consent_documents` has no entity. Keep it that way: the governance rule below |
| Worker or cron | Must not call it. Governance rule: `apps/worker/src/**` and `packages/db/src/scripts/**` never mention `consent_documents` or `deleteDueOriginals` |
| `changeConsent` single erasure | Unchanged: a super admin, one form, on request. It is not "automatic or bulk" (AP-G) |

### 1.4 Tests

**New: `tests/behaviour/consent-retention.test.ts`.**
- **The expiry matrix:**
  - open enrolment, not due;
  - closed 89 days ago, `not_yet`;
  - closed exactly 90 days ago, due (IST date);
  - completed, withdrawn and `not_completed` all end participation;
  - paused is participating;
  - re-enrolment in a later cohort stops the clock;
  - a general consent with an open enrolment in another programme, participating;
  - never enrolled, `never_enrolled`;
  - superseded, rejected and withdrawn rows are listed;
  - erased and already-deleted rows are not.
- **The gate:**
  - with the variable unset, `"true"` or `"1"`: the lib answers `gate_closed`, the action redirects `error=gate_closed`, and nothing changes (rows, files and storage untouched; no audit row);
  - the page shows `gateOff` and no form, in en, hi and bo.
- **With the gate set to `enabled`:**
  - a programme admin is forbidden (`/forbidden`);
  - for a super admin:
    - only rows still due are deleted;
    - a row whose participant was re-enrolled after the page rendered is `skipped`;
    - the status is unchanged, `review_note` and `files.original_filename` are null, and `files.deleted_at` is set;
    - the `_storage` stub received exactly the deleted keys;
    - there is one `consent.original_deleted` row per form, with `objectKey` and `participationEndedOn`, plus one `consent.retention_run`;
    - `/api/documents/<file>` answers 410 to the participant and to an admin;
    - `consentFor()` still answers `verified`;
    - the cohort page's consent totals are unchanged;
  - a second run deletes nothing (idempotent).
- **The race:** a re-enrolment inserted from a second connection while the deletion transaction holds the participant lock waits, and the deletion's re-check (taken before) has already decided. The assertion is that no form of a participant who is enrolled at the moment of the re-check is ever deleted.

**New governance: `tests/governance/test_187_consent_deletion_gated.test.mjs`:**
- `originalDeletionEnabled` compares with the literal `"enabled"`;
- `deleteDueOriginals` calls it and checks `super_admin`;
- nothing under `apps/worker/src` or `packages/db/src/scripts` references `consent_documents` or `deleteDueOriginals`;
- `.env.example` has the variable commented out.

`tests/behaviour/documents-api.test.ts` is unchanged (area 2's T2-03 owns it). The 410 case lives in the new file.

### 1.5 Risks, concurrency, upgrade, rollback

- **Irreversible.** Mitigations:
  - the gate defaults off;
  - super admin only, with a confirmation;
  - the ids must be ones the actor was shown, and are re-checked under lock;
  - at most 100 per run;
  - audited per row.
- **The DR mirror keeps copies** until IT deletes them (runbook). A follow-up could teach `backup.sh` to drop keys whose `files.deleted_at` is set; that is outside this area.
- **Upgrade.** Metadata-only `ADD COLUMN`s, and an FK on an all-NULL column. Safe on production-like data.
- **Rollback floor.** Once an original is deleted, an image older than this release would try to stream it. Its `resolveDocument` does not check `deleted_at` and would answer 502. So no image older than this release once any original is deleted. With the gate off, no such row exists.
- **Not done here (a legal question):** minimising the rest of the profile (phone, Hindi name, years, training language) after 90 days. AP-G names the original. Listed as an open question.

### 1.6 Decisions

1. **The status is kept and the bytes are deleted.** Verification evidence is "essential administrative information". Changing the status to `erased` would turn "verified" into "none" in every report 90 days later (L).
2. **An environment gate, not a database setting.** IT, not any admin, must act after legal approval.
3. **"Never enrolled" is never due.** It needs a human decision. The policy defines the end of participation, not its absence.
4. **The review note and the original filename go with the file.** Both can hold personal text; neither is verification evidence.
5. **No schedule.** A manual, super-admin batch is the most the gate allows. Even with the gate on, automatic running stays a separate code change.

---

## 2. H: free-text designation

### 2.1 Current behaviour (evidence)

- **Schema.** `designations` is a reference table (`packages/db/src/schema/ascend.ts:36-42`). `ascend_participants.designation_id` points at it, RESTRICT, beside free-text `designation_detail varchar(120)` (`:58-59`). Migration 0048 created the list empty (header and the `CREATE TABLE "designations"`).
- **Grid.**
  - `admin/entities/designations.ts` is a whole entity, registered at `admin/registry.ts:135`.
  - `admin/entities/ascend-participants.ts` shows `designationId` (`:105`), validates it as a uuid (`:134-135`), edits it (`:168-169`), and imports it by label in CSV (`:26-28`; `admin/references.ts:249-254`).
  - The CSV alias rule maps a `designation` header onto `designationId` only when the entity has no `designation` field (`admin/data/[entity]/csv.ts:327-332`).
- **Readers that join the label:**
  - `lib/programmes/participant.ts:103,115` (`/programmes/profile`);
  - `admin/programmes/participants/[id]/page.tsx:97,110,202`;
  - `lib/training/attendance.ts:112,126` (the staff roster projection; area 2's T2-02 owns this file);
  - `lib/rtt/attendance.ts:304-311` returns `designation: null` for RTT (no change).
- **The projection field.** `lib/programmes/visibility.ts:35-50` names the field `designation`; no change.
- **Participant view.** `/programmes/profile` is read-only (`programmes/profile/page.tsx:1-3`).
- **Seed.** `packages/db/src/scripts/seed_demo.ts:125-129,151-166` inserts six labels as demo data and points three profiles at them.
- **Reports.** The cohort CSV has no designation column (`api/admin/programmes/cohorts/[id]/report/route.ts:21-34`).
- **Governance.** `tests/governance/test_184:19-21`: `lib/training/access.ts` never reads designation. It still holds.

### 2.2 Change

**Migration 0051 (with G):**
```sql
ALTER TABLE "ascend_participants" ADD COLUMN "designation" varchar(120);
ALTER TABLE "ascend_participants" ADD CONSTRAINT "ascend_participants_designation_check"
  CHECK ("designation" IS NULL OR (char_length("designation") BETWEEN 1 AND 120 AND "designation" = btrim("designation")));
```
- `designation_id`, its FK, the `designations` table and `designation_detail` all stay (expand-only).
- A later contract release, after a soak, drops `designation_id` and `designations`. It is not in this area.

**`_post/023_designation_text.sql`.** A ledgered backfill, idempotent, with a self-check:
```sql
SET LOCAL lock_timeout = '5s';
-- AP-H: each profile's listed designation becomes its free text, as written. "Other" stays "Other"; the detail stays in designation_detail.
UPDATE public.ascend_participants ap
   SET designation = left(btrim(d.label), 120)
  FROM public.designations d
 WHERE d.id = ap.designation_id AND ap.designation IS NULL AND btrim(d.label) <> '';
DO $$
DECLARE missed bigint;
BEGIN
  SELECT count(*) INTO missed FROM public.ascend_participants WHERE designation_id IS NOT NULL AND designation IS NULL;
  IF missed > 0 THEN RAISE EXCEPTION '[_post/023] % profiles have a listed designation and no text', missed; END IF;
  RAISE NOTICE '[_post/023] designations carried over: %', (SELECT count(*) FROM public.ascend_participants WHERE designation IS NOT NULL);
END $$;
```
- `updated_at` is not touched: it is a data move, not a person's edit.
- The catalog check gets an invariant: `designationsNotCarriedOver` = count of rows with `designation_id IS NOT NULL AND designation IS NULL`. It must be 0.

**App.**
- **`admin/entities/ascend-participants.ts`:**
  - `designationId` becomes `designation` in `displayColumns`, `formFields` and `formSchema` (`designation: z.string().trim().min(2).max(120).optional().nullable()`).
  - `designationDetail` stays.
  - Export `normalisePhone` (needed by I).
  - Header comment: designation is free text. The CSV `designation` column is now the text itself: the alias rule no longer applies, because `designation` is a form field. An old file's `designation,Principal` therefore lands as "Principal".
- **`admin/entities/designations.ts`:** delete it.
- **`admin/registry.ts`:** remove the import and the `designations:` entry.
- **`admin/references.ts`:** leave the `designations` LABELS entry. It is harmless and keeps old ids readable; remove it in the contract release.
- **`lib/programmes/participant.ts`:** `designation: ascendParticipants.designation`; drop the `designations` import and the join.
- **`admin/programmes/participants/[id]/page.tsx`:** the same at `:97,110`. `:202` keeps `[p.designation, p.designationDetail].filter(Boolean).join(" · ")` and uses the label `tCol("designation")`.
- **`lib/training/attendance.ts:112,126`:** `designation: ascendParticipants.designation`, and drop the join. This must be applied after area 2's T2-02 edits there (⚠).
- **The participant edits her own designation.**
  - `programmes/profile/page.tsx` gets a small form under the designation row: one text input, `maxLength` 120, and Save.
  - New `programmes/profile/actions.ts` `saveMyDesignationAction(formData)`:
    1. `auth()`, else redirect to `/login`.
    2. `myParticipant(db, session.user.id)`. No id is taken from the form. No row: `notFound()`.
    3. Refuse when the profile is inactive (`?error=inactive`).
    4. Validate with the same zod rule (trim, 2-120, or empty for none).
    5. In one transaction: `UPDATE ascend_participants SET designation, updated_at WHERE id = me.id AND user_id = session.user.id`, and `recordAuditTx(tx, { action: "ascend_participant.designation_changed", entityType: "ascend_participant", entityId, userId, metadata: { by: "self" } })`. Fields, not values: the participants grid audits changed fields only.
    6. Redirect with a fixed `?done=saved` or `?error=invalid|inactive`.
  - Nothing else on the profile becomes editable.
- **Shown in reports and exports:**
  - the cohort CSV gets a `designation` column, appended at the end so existing header assertions hold (owned by T3-06, which owns the route);
  - the cohort page shows the designation after the name (T3-06);
  - the grid export carries the column (`displayColumns`);
  - `myParticipant` keeps returning `designation` and `designationDetail`.
- **Institution or school stays optional.** No change: `institution_kind` `na` (0048 shape CHECK).

**Integration branch.** None of these files differ there; they merge as they are.

### 2.3 Authorization and bypass routes

- Designation is never read by authorization; `test_184` already pins `lib/training/access.ts`.
- The grid and CSV are for admins only (entity roles).
- The self-edit is owner-resolved (`user_id = session`). It touches only her row's `designation`; there is no participant id in the form.
- A trainer still sees designation through the projection (`visibility.ts`), unchanged.

### 2.4 Tests

**Change:**
- `tests/behaviour/admin-ascend-participants.test.ts`:
  - `:78-81`: drop `["designations","designations"]` from the entity list;
  - `:104-125`: delete the designation-grid half; keep the State half;
  - `:246-250`: `changedFields` becomes `["designation","phone"]`;
  - `:287-323`:
    - the CSV header keeps `designation`;
    - `Principal ${t}` lands as text in `designation`;
    - line 8 (`No such designation`) now imports as text, so the assertion at `:312` becomes "line 8 is accepted"; add a new bad line with a 121-character designation, refused per line in en, hi and bo;
  - `:408-420`: the participant grid shows the text; the help key becomes `help.designation`; the designations grid assertions are removed.
- `tests/behaviour/admin-ascend-participant-detail.test.ts:99-122`, `programmes-participant.test.ts:71-84,287`, `staff-pii-projection.test.ts:106-130`: replace `designation_id` and the `designations` fixture row with a `designation` text value. The expected texts stay the same ("Principal ... · Senior").

**New:**
- `tests/behaviour/ascend-records-schema.test.ts` (T3-01):
  - the column and CHECK exist (a 121-character or untrimmed value is refused with `ascend_participants_designation_check`);
  - running `_post/023`'s UPDATE and DO block on a rolled-back transaction copies `label` for a row with `designation_id`, leaves an already-set `designation` alone, and a second run changes 0 rows;
  - the self-check raises when a row is left without text (simulate with a blank label).
- `programmes-participant.test.ts` adds "she edits her own designation":
  - saved and audited with `{ by: "self" }` and no value;
  - another participant's row is untouched;
  - an inactive profile is refused;
  - 1 or 121 characters are refused in words in en, hi and bo;
  - the page shows the new text after reload.

**Governance:** `test_184` is unchanged.

**E2E (T3-10):**
- `seed_demo.ts` writes `designation` text (`'ZEO'`, `'Headmaster'`, `'Principal'`) and stops inserting `designations` rows;
- `05-admin` edits Phuntsog's designation to "DIET Coordinator" in the grid;
- `03-ascend`: Tashi changes hers on her profile.

### 2.5 Risks, upgrade, rollback

- **Upgrade.** Production has no ASCEND rows until spec 172 ships, so the backfill touches 0 rows there. On demo and scratch databases it is a few rows. The CHECK scan is trivial.
- **N-1.** An older image reads `designation_id` and shows nothing for profiles written by the new image (no data lost). If an older image runs after release and edits designations through the old picker, re-running `_post/023`'s UPDATE by hand after rolling forward carries them over. It is idempotent; the runbook line is in the release notes.
- **Free text drifts** ("Head master"). That is acceptable: it is descriptive, never aggregated or authorising.

### 2.6 Decisions

1. **The column is kept as written** (no normalising beyond trim). "Other" plus detail is shown as "Other · detail", which keeps existing values exactly.
2. **The designations grid is removed** rather than kept as a suggestions list (nobody asked for suggestions). The table stays until the contract release.
3. **Participants edit only their own designation** ("editable in participant forms"); all other profile fields stay admin-edited.

---

## 3. I: secure bulk onboarding of participant logins

### 3.1 Current behaviour (evidence)

- **One login at a time.** `createUserAction` (`admin/users/actions.ts:141-245`):
  - `admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { must_change_password: true } })` (`:168-177`);
  - then an upsert of `public.users`, with role and active (`:189-198`);
  - an optional compare-and-set link to a teacher or mentor record (`./link.ts`);
  - a rollback on failure, `rollbackNewAccount` (`:259-283`);
  - the audit `admin.user.create` with the email (`:226-238`).
- **No invite e-mails.** "ACCOUNTS ARE CREATED WITH A PASSWORD, NOT AN INVITE EMAIL" (`:9-14`). `authEmailEnabled()` reads `AUTH_EMAIL_ENABLED` (`lib/auth-email.ts:28-30`), which is false in production.
- **Must change password.** `MUST_CHANGE_PASSWORD` (`lib/password-policy.ts:52`) is enforced in `proxy.ts`. The first sign-in lands on Settings (`auth-initial-password` test).
- **Linking a login to an ASCEND profile.** One at a time, `linkLoginAction` (`admin/programmes/participants/[id]/actions.ts:24-71`): compare-and-set `WHERE user_id IS NULL`; the login must be active, not deleted, and `member` or `teacher` (`ASCEND_LOGIN_ROLES`, `admin/entities/ascend-participants.ts:47-48`).
- **Profiles in bulk.** The grid CSV imports profiles (`ascend-participants` entity) with `duplicateKey: ["fullName","phone"]` (`:180`; `csv.ts:489-497`). It creates no logins and no enrolments.
- **Enrolments in bulk.** The `programme-enrolments` entity CSV: a separate file, with ids or names.
- **Recovery links.** `/auth/confirm` redeems a `token_hash` on GET (`app/auth/confirm/route.ts:42-56`). A link preview (WhatsApp, a mail scanner) that fetches the URL therefore consumes a one-time recovery link.
- **Tests.** Governance `test_172:190-215` pins `deleteUser(newId)` and `email_confirm: true` in `actions.ts`.

### 3.2 Activation: initial password versus `generateLink`

| | Random unknown password + `must_change_password`, then "Set password" at handover (chosen) | `auth.admin.generateLink({ type: "recovery" })` handed over |
|---|---|---|
| Works with e-mail off | Yes | Yes (no e-mail is sent) |
| A credential in a file or report | None: the bulk run creates no usable credential | A bearer link per person, shown to the admin and carried in chat |
| Expiry and one-use | The admin-set password is usable until changed; the change is forced at first sign-in | Expires (Supabase OTP expiry, 1 h by default) |
| Consumed by link previews | No | **Yes**: `/auth/confirm` verifies on GET (`route.ts:53`) |
| New code | None (the existing `setPasswordAction`, audited, ends sessions, sets must-change) | Link generation, display, re-issue |
| When e-mail is on later | The holder can also use self-service "Forgot password" | Becomes unnecessary |

Decision: bulk creation makes logins nobody can use yet. Each is activated by an admin's "Set password" (`admin/users/actions.ts setPasswordAction`, unchanged) at the moment of handover, and the person must change it at first sign-in. `shortcut:` when `AUTH_EMAIL_ENABLED=true`, add a "Send activation e-mail" button that calls `resetPasswordForEmail`.

### 3.3 Change

**Format (one cohort per upload, chosen on the page).** The header is the participants grid's own field names plus `email`. The order is free and unknown columns are refused.
```
fullName,email,phone,hindiName,institutionKind,school,institutionName,zone,district,state,designation,designationDetail,roleJoinedYear,expectedRetirementYear,leadershipYears,preferredTrainingLanguage
```
- **Required:** `fullName`, `institutionKind`, and at least one of `email` or `phone`.
- **Places by name or code** as in the grid (`school` resolves `schoolId`, and so on), through `resolveReferenceNames`.
- **A header named like a password is refused** (`/pass(word)?|pwd|secret/i`), with the sentence `onboarding.error.passwordColumn`. A file can never carry credentials.
- **At most 200 data rows** per file (sequential Auth calls); the server action body stays far below 1 MB.
- **Sample:** `ONBOARDING_SAMPLE` is a string constant in `lib/programmes/onboarding.ts`, rendered in a `<pre>` and downloadable client-side through a Blob. A test parses it with zero errors.

**`lib/accounts.ts` (new, `server-only`).** Extracted from `admin/users/actions.ts`; behaviour unchanged:
```ts
export async function createAuthLogin(admin: SupabaseAdmin, input: { email: string; name: string; password: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }>
  // admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name }, app_metadata: { [MUST_CHANGE_PASSWORD]: true } })
export async function upsertProfile(conn: Db, input: { id: string; email: string; name: string | null; role: RoleName }): Promise<void>  // the INSERT ... ON CONFLICT of actions.ts:189-198
export async function rollbackNewAccount(admin: SupabaseAdmin, id: string): Promise<"ok" | "profile_left" | "login_left">  // actions.ts:259-283, without the messages
```
- `createUserAction` calls these. Its messages and audit are unchanged.
- `test_172` reads `lib/accounts.ts` for `deleteUser(` and `email_confirm: true`, and keeps `actions.ts` for `requireAdmin()` and `assignableBy`.

**`lib/programmes/onboarding.ts` (new, `server-only`).**
```ts
export const ONBOARDING_MAX_ROWS = 200;
export type RowOutcome = "created_login" | "created_profile" | "linked" | "enrolled" | "unchanged" | "error";
export type RowReport = { line: number; fullName: string; email: string | null; outcome: RowOutcome; message: string | null };
export async function onboardParticipants(deps: { db: Db; admin: SupabaseAdmin; t: Translate }, actor: { id: string; role: RoleName },
  input: { cohortId: string; csv: string }): Promise<{ ok: boolean; rows: RowReport[]; counts: Record<RowOutcome, number> }>
```

**Before any write:**
1. The actor is `programme_admin` or `super_admin`.
2. The cohort exists, its programme has `workflow = 'tracking'`, and its status is `planned` or `running`. Otherwise `error.cohortNotTracking`.
3. Parse with Papa (`header: true`). Unknown or password-like headers refuse the whole file. 0 rows or more than 200 rows refuse it too.
4. **For each row** (pure: no writes):
   - `unescapeFormulaCell` each cell;
   - lowercase and trim the e-mail, check its form;
   - `normalisePhone` (exported from the entity);
   - resolve place names (one query per column for the file);
   - `coerceFormValues` and `ascendParticipantsEntity.formSchema.safeParse` (minus `userId`);
   - `entityFilledColumns` (place fill-in) and `entityRowProblems`, the same rules as the grid;
   - errors are per line, in the admin's language (`issueLine`, `problemsText`).
5. **Duplicates within the file:** the same e-mail, or the same folded name and phone, as an earlier line gives `error.repeatsLine {line}`.

**Per valid row, in its own transaction:**
1. **The lock.** `SELECT pg_advisory_xact_lock(hashtext('onboard:' || <email or folded name|phone>))` serialises two uploads of the same person. Each row is its own transaction, so one bad row never blocks the others.
2. **Look up again, under the lock** (the authoritative read):
   - `login` = `users` by email. If found, it must be active, `deleted_at IS NULL`, and its role in `ASCEND_LOGIN_ROLES`. Otherwise `error.loginOtherKind` or `error.loginInactive`. An existing login's role is never changed.
   - `byLogin` = `ascend_participants WHERE user_id = login.id`.
   - `byKey` = `ascend_participants` with the same folded name and phone (only when a phone is given), `FOR UPDATE`.
   - **Conflicts are refused, never guessed:**
     - `byLogin` and `byKey` are different rows: `error.emailBelongsToOther`;
     - `byKey` is linked to another login: `error.profileHasOtherLogin`;
     - a found profile has `active = false`: `error.profileInactive`. It is never reactivated.
   - **Name-only near-match:** no phone, no login, and an unlinked profile with the same folded name exists. The row gets `error.ambiguousName` ("add her phone to tell them apart, or link her by hand").
3. **Profile.** `profile = byLogin ?? byKey`. If none: `INSERT INTO ascend_participants (...validated fields)`, outcome `created_profile`. An existing profile's fields are never overwritten; differences are ignored (documented on the page).
4. **Login, only if an e-mail is given and no login exists:**
   - `createAuthLogin(admin, { email, name: fullName, password: randomBytes(32).toString("base64url") })`. The password is never stored, logged, returned or audited;
   - then `upsertProfile(tx, { id, email, name, role: "member" })`.
   - If GoTrue answers that the address is already registered but there was no `public.users` row (an orphan), the row gets `error.authOrphan` ("an account exists outside the user list; ask IT").
   - Any later failure in the transaction runs `rollbackNewAccount` after the rollback (the existing pattern).
5. **Link, compare-and-set:** `UPDATE ascend_participants SET user_id = $login WHERE id = $profile AND user_id IS NULL`. 0 rows: re-read. Linked to the same login is fine; otherwise `error.profileHasOtherLogin`. The unique `ascend_participants_user_uq` is the backstop.
6. **Enrol:**
   ```sql
   INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, status, source, status_changed_at, status_changed_by_user_id)
   VALUES ($p, $c, $profile, 'active', 'import', now(), $actor)
   ON CONFLICT (cohort_id, ascend_participant_id) WHERE ascend_participant_id IS NOT NULL DO NOTHING
   ```
   - 0 rows means she is already in this cohort, whatever its status. A withdrawn enrolment is not reopened: outcome `unchanged` with a message naming the status.
   - Error 23505 on `programme_enrolments_open_participant_uq` means she is open in another cohort: `error.otherOpenEnrolment {cohort}`.
7. **Audit**, `recordAuditTx(tx, ...)`, in the row's transaction:
   - `admin.user.create` `{ email, role: "member", via: "onboarding" }` for a new login (the same taxonomy as the single create);
   - `ascend_onboarding.row` `{ line, cohortId, profile: "created" | "matched", login: "created" | "linked" | "existing" | "none", enrolment: "created" | "existing" }`.
8. **Outcome:**
   - `created_login`: new login, whether or not the profile is new;
   - `linked`: existing login linked;
   - `created_profile`: no e-mail;
   - `enrolled`: an existing profile, newly enrolled;
   - `unchanged`.

**After the loop:**
- `recordAudit({ action: "ascend_onboarding.bulk_import", entityType: "cohort", entityId: cohortId, metadata: { rows, ...counts } })`.
- The report rows carry line, name, e-mail, outcome and message. They carry no password, because no password exists in this code path outside a local variable.

**UI.**
- **New page: `admin/programmes/onboarding/page.tsx`.**
  - `requireRole(["programme_admin","super_admin"])`.
  - Contents: an intro; the format table (column, required, example); the sample in `<pre>` with "Download sample"; the cohort `<select>` (tracking programmes, planned or running cohorts); a file input (`.csv`); the activation sentence (`onboarding.activation`).
- **New `admin/programmes/onboarding/onboarding-form.tsx`** (client): it reads the file as text, as `admin/data/[entity]/import-csv.tsx` does, calls the action, and renders the report table with "Download this report (CSV)" (a client-side Blob with the same columns).
- **New `admin/programmes/onboarding/actions.ts`:** `onboardAction(cohortId: string, csv: string)`, which runs `requireRole([...])`, `isUuid(cohortId)`, then `onboardParticipants` and `revalidatePath("/admin/programmes")`.
- **`admin/programmes/page.tsx`:** a header link "Onboard participants" beside the consent and reports links (`:57-58`).
- **`admin/programmes/participants/[id]/page.tsx`** (login section, `:211-225`):
  - when the login's `last_seen_at IS NULL`, a chip "Has never signed in";
  - a link "Set a first password on Users" to `/admin/users`.

**Integration branch.** `admin/users/create-user-form.tsx` differs there and is not touched. `admin/users/actions.ts` is the same on both branches.

### 3.4 Authorization, privacy and bypass routes

- **Page:** proxy `/admin` plus `requireRole` on the page.
- **Action:** `requireRole`, then the lib re-checks the role.
- **Roles.** Only `member` is ever assigned (no admin role can be minted from a file). Existing logins keep their role. Admin, mentor and observer logins are refused.
- **Never relink:** compare-and-set plus the unique index. Matching needs the e-mail, or name plus phone; a name alone is never enough.
- **No credentials:**
  - password headers are refused;
  - a random password is used once in memory;
  - audit metadata never has a `password` key (governance);
  - errors from GoTrue are passed through as their message only (as today). They never include the request body.
- **The grid CSV for participants and enrolments stays** for admins. It cannot create logins.
- **People without e-mail** get a profile and an enrolment and no login (`created_profile`). A later upload with their e-mail (matched by name and phone) creates and links the login.

### 3.5 Tests

**New: `tests/behaviour/ascend-onboarding.test.ts`** (fake GoTrue from `_fake_gotrue.ts`, real Postgres):
- the sample parses clean;
- per-line errors in en, hi and bo (missing name; no e-mail and no phone; bad e-mail; unknown school; 121-character designation);
- `passwordColumn` refuses the file and nothing is written;
- more than 200 rows are refused;
- a tracking cohort only (an RTT cohort is refused);
- **matching:**
  - a new person with an e-mail gives `created_login` (`users` role `member`, active; `app_metadata.must_change_password` true; `email_confirm`; profile linked; enrolment `source = import`);
  - no e-mail gives `created_profile`, and no auth call is made;
  - an existing unlinked profile (same name and phone) with a new e-mail creates the login and links it;
  - an existing `teacher` login with no profile is linked, and the role stays `teacher`;
  - existing mentor, admin, inactive or deleted logins are refused;
  - an inactive profile is refused and stays inactive;
  - two candidate profiles give a conflict;
  - a name-only near-match gives `ambiguousName`;
  - repeated lines in the file are reported with the earlier line number;
- **enrolment:** open in another cohort is refused, naming the cohort; withdrawn in this cohort stays `unchanged` and stays withdrawn;
- **idempotency:** the same file again is all `unchanged`, with no new users, profiles or enrolments;
- **concurrency:** two `onboardParticipants` calls with the same file in parallel give exactly one login, one profile and one enrolment per person, and both reports are well formed;
- **failure:** the enrolment insert fails after the login is created (simulate with a cohort whose programme is deactivated mid-run, or a stub). Then `deleteUser` is called, `public.users` has no row and the report says so;
- **no secrets:** the report, the `ascend_onboarding.*` and `admin.user.create` audit rows, and captured `console` output contain no generated password. The test captures the value through the fake GoTrue and searches for it;
- non-admins get `/forbidden` (action) and 403 (page via proxy);
- the new login cannot sign in (the fake GoTrue refuses the unknown password). After `setPasswordAction`, it signs in and lands on Settings (reuse the `auth-initial-password` harness).

**New governance: `tests/governance/test_188_onboarding_no_passwords.test.mjs`:**
- `lib/programmes/onboarding.ts` uses `randomBytes(` for the password and never passes it to `recordAudit`, `console` or a returned object (no `password` property in returned or report types);
- the header refusal regex exists;
- the page and action call `requireRole`.

**Changed:**
- `tests/governance/test_172_admin_user_management.test.mjs:190-215`: read `lib/accounts.ts`;
- the existing `admin-user-link`, `auth-initial-password` and `member-role` suites must stay green after the extraction.

**E2E (T3-10), `05-admin`:**
- progadmin opens Onboard participants, downloads the sample and uploads a 3-row CSV: a new person with an e-mail; Phuntsog (existing, no e-mail, same phone) into the pilot cohort; a bad row;
- the report shows created, enrolled and one error;
- a second upload is all unchanged;
- the new login is refused at sign-in. Progadmin sets a first password on Users, and the person signs in and lands on Settings.

### 3.6 Risks

- **A Supabase call inside an open transaction** holds one connection for a few hundred milliseconds per row. The work is sequential and capped at 200 rows (PR #23: one pool per process).
- **GoTrue rate limits on admin calls** (unlikely; the cap bounds it).
- **An orphaned `auth.users` row** from a crash between `createUser` and the commit: `rollbackNewAccount` covers errors. A process kill can still leave one. A re-upload then reports `authOrphan` for IT, as the single create already risks.
- **Rollback floor:** none. It is a new page; older images ignore it.

### 3.7 Decisions

1. **Tracking programmes only**, one cohort per upload. RTT teachers come from the teachers roster and area A's auto-enrolment.
2. **Never overwrite a stored profile, never change a role, never reactivate.** The report says why.
3. **An e-mail or a phone is required on every row.** A name alone cannot be matched safely, so re-uploads could duplicate.
4. **Activation is the existing per-person "Set password"**; `generateLink` is rejected (link previews consume it).

---

## 4. J: programme-configurable automatic completion

### 4.1 Current behaviour (evidence)

- **No automatic rule.**
  - `lib/programmes/completion.ts:1-7`: "there is no automatic rule (BQ-25 ...) INDICATORS, warnings that never block".
  - `recordCompletion` (`:79-119`) needs a reason only for `not_completed` (`:85-86`) and refuses its own (`:96`).
  - The status change and audit (`programme_enrolment.completion_recorded`) commit together (`:98-116`).
- **Requirement flags.**
  - "Required tasks" come from `assignments.required_for_completion` (`completion.ts:25-51`, active tasks only, `:43`). "Done" means approved, or submitted for a no-review task (`:32-35`).
  - There is no per-phase or per-session requirement flag (`packages/db/src/schema/rtt.ts:252-280`, `:105-160`).
- **The "held" rule.** `status = 'held'`, or `scheduled` in the past; cancelled never counts (`lib/programmes/progress.ts:127-149`, `:197-200`). Attendance is keyed by enrolment for tracking programmes and by teacher for RTT (`rtt.ts:186-206`; `_post/022` `rtt_mark_fits`).
- **The cohort page and action.** `admin/programmes/cohorts/[id]/page.tsx:145-161` (the form) and `actions.ts:15-34`. The CSV is `api/.../cohorts/[id]/report/route.ts`.
- **The grid Status column** lets an admin set her own outcome (`admin/entities/programme-enrolments.ts:28-31`; `release-readiness.md:67`). **Area 2's T2-07 closes this**: an actor-aware `validate` refuses one's own status change and requires a fresh reason for any move into or out of an outcome (`area2-delivery-reviews.md` §4). This design does not touch `programme-enrolments.ts`.
- **Lock behaviour.** A mark or an attempt takes `FOR SHARE` on its enrolment (`_post/022:76-80`, `:229-230`). An enrolment `UPDATE` therefore waits behind live marks.
- **The one-open rule.** RTT has one open enrolment per teacher per programme (`programme_enrolments_open_teacher_uq`, `enrolments.ts:185-188`). An RTT "cycle" therefore cannot be a second open cohort enrolment.

### 4.2 Configuration model (migration 0052)

```sql
SET LOCAL lock_timeout = '5s';
CREATE TABLE "completion_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "programme_id" uuid NOT NULL REFERENCES "programmes"("id") ON DELETE restrict,
  "cohort_id" uuid,                                   -- NULL = every cohort of the programme
  "label" varchar(80) NOT NULL,
  "closes_enrolment" boolean NOT NULL,                -- true: meeting it completes the enrolment; false: a cycle completion beside an open enrolment (RTT)
  "min_attendance_pct" smallint DEFAULT 80 NOT NULL,  -- AP-J default 80; 0 = attendance is not a requirement
  "active" boolean DEFAULT false NOT NULL,            -- inactive until an admin turns it on
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamptz DEFAULT now() NOT NULL, "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "completion_rules_id_programme_uq" UNIQUE ("id","programme_id"),
  CONSTRAINT "completion_rules_programme_label_uq" UNIQUE ("programme_id","label"),
  CONSTRAINT "completion_rules_pct_check" CHECK ("min_attendance_pct" BETWEEN 0 AND 100),
  -- RTT is continuing development: a cycle never closes the RTT enrolment.
  CONSTRAINT "completion_rules_rtt_cycle_check" CHECK ("programme_id" <> '00000000-0000-0000-0000-000000000101' OR NOT "closes_enrolment"),
  CONSTRAINT "completion_rules_cohort_fk" FOREIGN KEY ("cohort_id","programme_id") REFERENCES "cohorts"("id","programme_id") ON DELETE restrict
);
CREATE TABLE "completion_rule_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "rule_id" uuid NOT NULL, "programme_id" uuid NOT NULL,
  "phase_id" uuid, "assignment_id" uuid, "rtt_session_id" uuid,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "completion_rule_items_one_kind" CHECK (num_nonnulls("phase_id","assignment_id","rtt_session_id") = 1),
  CONSTRAINT "completion_rule_items_rule_fk" FOREIGN KEY ("rule_id","programme_id") REFERENCES "completion_rules"("id","programme_id") ON DELETE cascade,
  CONSTRAINT "completion_rule_items_phase_fk" FOREIGN KEY ("phase_id","programme_id") REFERENCES "phases"("id","programme_id") ON DELETE restrict,
  CONSTRAINT "completion_rule_items_assignment_fk" FOREIGN KEY ("assignment_id","programme_id") REFERENCES "assignments"("id","programme_id") ON DELETE restrict,
  CONSTRAINT "completion_rule_items_session_fk" FOREIGN KEY ("rtt_session_id","programme_id") REFERENCES "rtt_sessions"("id","programme_id") ON DELETE restrict
);
CREATE UNIQUE INDEX "completion_rule_items_phase_uq" ON "completion_rule_items" ("rule_id","phase_id") WHERE "phase_id" IS NOT NULL;
CREATE UNIQUE INDEX "completion_rule_items_assignment_uq" ON "completion_rule_items" ("rule_id","assignment_id") WHERE "assignment_id" IS NOT NULL;
CREATE UNIQUE INDEX "completion_rule_items_session_uq" ON "completion_rule_items" ("rule_id","rtt_session_id") WHERE "rtt_session_id" IS NOT NULL;
CREATE TABLE "enrolment_completions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "enrolment_id" uuid NOT NULL, "programme_id" uuid NOT NULL,
  "rule_id" uuid,                                     -- NULL: an admin's completion where no rule applies
  "method" varchar(8) NOT NULL,                       -- auto | admin
  "closed_enrolment" boolean NOT NULL,                -- did this record close the enrolment
  "completed_on" date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date) NOT NULL,
  "recorded_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "reason" varchar(240),
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,      -- the figures when recorded
  "lapsed_at" timestamptz,                            -- auto only: requirements no longer met since
  "revoked_at" timestamptz, "revoked_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null, "revoke_reason" varchar(240),
  "created_at" timestamptz DEFAULT now() NOT NULL, "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "enrolment_completions_method_check" CHECK ("method" IN ('auto','admin')),
  CONSTRAINT "enrolment_completions_auto_check" CHECK ("method" <> 'auto' OR ("rule_id" IS NOT NULL AND "recorded_by_user_id" IS NULL)),
  CONSTRAINT "enrolment_completions_admin_reason_check" CHECK ("method" <> 'admin' OR "reason" IS NOT NULL),
  CONSTRAINT "enrolment_completions_lapse_check" CHECK ("lapsed_at" IS NULL OR "method" = 'auto'),
  CONSTRAINT "enrolment_completions_revoke_check" CHECK (("revoked_at" IS NULL) = ("revoke_reason" IS NULL)),
  CONSTRAINT "enrolment_completions_enrolment_fk" FOREIGN KEY ("enrolment_id","programme_id") REFERENCES "programme_enrolments"("id","programme_id") ON DELETE restrict,
  CONSTRAINT "enrolment_completions_rule_fk" FOREIGN KEY ("rule_id","programme_id") REFERENCES "completion_rules"("id","programme_id") ON DELETE restrict
);
-- No duplicate completion events: one live record per enrolment and rule (and one live rule-less admin record).
CREATE UNIQUE INDEX "enrolment_completions_live_uq" ON "enrolment_completions"
  ("enrolment_id", coalesce("rule_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "revoked_at" IS NULL;
CREATE INDEX "enrolment_completions_enrolment_idx" ON "enrolment_completions" ("enrolment_id");
CREATE INDEX "completion_rule_items_rule_idx" ON "completion_rule_items" ("rule_id");
-- self-check DO block: the three tables and the live unique index exist
```
- **Drizzle:** a new `packages/db/src/schema/completion.ts`, exported from `schema/index.ts`, with `COMPLETION_METHODS`.
- **RLS:** all three tables get RLS on and API grants revoked from `_post/always/001` and `002` automatically.
- **Catalog:** `catalog-expected.json` gains 3 tables, the numbered count +2 and the post count +2 across G/H/J (`--write-expected` after the merge order is final). Invariant `completionsLiveTwice`: `SELECT count(*) FROM (SELECT enrolment_id, rule_id FROM enrolment_completions WHERE revoked_at IS NULL GROUP BY 1,2 HAVING count(*) > 1) x`, which must be 0.

**What the rule items mean:**
- **Phase item:** the enrolment's `enrolment_phases.status` is `completed` or `exempt`. Not allowed on an RTT rule: RTT keeps its phase on the teacher (`teachers.current_phase_id`), not per enrolment. The entity validates this.
- **Assignment item:** a task. It is done when an attempt is `approved`, or `submitted` for a task with `requires_review = false` (the rule `requiredTasks` already uses). It applies to an enrolment when the task has no cohort or the enrolment's cohort. It stays required even if the task is closed (`active = false`): explicit is explicit. The cohort page names it so an admin can replace it.
- **Session item:** a required session. It applies when the session is not cancelled and (`cohort_id IS NULL` (RTT) or `cohort_id` = the enrolment's cohort).
  - **Attended:** a `present` or `late` mark for (session, enrolment), or for (session, teacher) for RTT.
  - **Pending:** applying and not yet held.
  - **Meeting attendance:** `min_attendance_pct > 0`, at least one applying session, none pending, and `attended * 100 >= pct * applying` (integers: 80% of 7 sessions needs 6).
  - **`excused` counts as not attended**, matching the "attended" figure on every page. **A late joiner is not exempt from earlier sessions**; the admin override covers it.
- **"Met":** at least one real requirement (phase items, task items, or attendance with `pct > 0` and session items), and every requirement satisfied. A rule with nothing in it completes nobody ("never invent the mandatory list").

### 4.3 The one definition, applied for every writer (`_post/024_completion_rules.sql`)

```sql
SET LOCAL lock_timeout = '5s';

-- Read by the pages (lib/programmes/completion.ts) and applied below: one row per (enrolment, applicable rule).
CREATE OR REPLACE FUNCTION public.completion_rule_status(p_enrolments uuid[], p_now timestamptz)
RETURNS TABLE (enrolment_id uuid, rule_id uuid,
  sessions_required int, sessions_held int, sessions_attended int,
  phases_required int, phases_done int, tasks_required int, tasks_done int,
  missing_phase_ids uuid[], missing_assignment_ids uuid[], met boolean)
LANGUAGE sql STABLE AS $$
  WITH r AS (
    SELECT e.id AS enrolment_id, e.cohort_id, e.teacher_id, cr.id AS rule_id, cr.min_attendance_pct AS pct
      FROM public.programme_enrolments e
      JOIN public.completion_rules cr ON cr.programme_id = e.programme_id AND (cr.cohort_id IS NULL OR cr.cohort_id = e.cohort_id)
     WHERE e.id = ANY (p_enrolments)
  ), s AS (
    SELECT r.enrolment_id, r.rule_id, count(*)::int AS required,
      count(*) FILTER (WHERE ss.status = 'held' OR (ss.status = 'scheduled' AND ss.scheduled_at < p_now))::int AS held,
      count(*) FILTER (WHERE (ss.status = 'held' OR (ss.status = 'scheduled' AND ss.scheduled_at < p_now))
        AND EXISTS (SELECT 1 FROM public.rtt_attendance a WHERE a.rtt_session_id = ss.id AND a.status IN ('present','late')
                      AND (a.enrolment_id = r.enrolment_id
                           OR (ss.programme_id = '00000000-0000-0000-0000-000000000101' AND a.teacher_id = r.teacher_id))))::int AS attended
      FROM r JOIN public.completion_rule_items i ON i.rule_id = r.rule_id AND i.rtt_session_id IS NOT NULL
      JOIN public.rtt_sessions ss ON ss.id = i.rtt_session_id
     WHERE ss.status <> 'cancelled' AND (ss.cohort_id IS NULL OR ss.cohort_id = r.cohort_id)
     GROUP BY 1, 2
  ), ph AS (
    SELECT r.enrolment_id, r.rule_id, count(*)::int AS required,
      count(*) FILTER (WHERE ep.status IN ('completed','exempt'))::int AS done,
      array_agg(i.phase_id) FILTER (WHERE ep.status IS NULL OR ep.status NOT IN ('completed','exempt')) AS missing
      FROM r JOIN public.completion_rule_items i ON i.rule_id = r.rule_id AND i.phase_id IS NOT NULL
      LEFT JOIN public.enrolment_phases ep ON ep.enrolment_id = r.enrolment_id AND ep.phase_id = i.phase_id
     GROUP BY 1, 2
  ), tk AS (
    SELECT r.enrolment_id, r.rule_id, count(*)::int AS required,
      count(*) FILTER (WHERE x.done)::int AS done,
      array_agg(a.id) FILTER (WHERE NOT x.done) AS missing
      FROM r JOIN public.completion_rule_items i ON i.rule_id = r.rule_id AND i.assignment_id IS NOT NULL
      JOIN public.assignments a ON a.id = i.assignment_id AND (a.cohort_id IS NULL OR a.cohort_id = r.cohort_id)
      CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.assignment_submissions sb
             WHERE sb.assignment_id = a.id AND sb.enrolment_id = r.enrolment_id
               AND (sb.status = 'approved' OR (sb.status = 'submitted' AND NOT a.requires_review))) AS done) x
     GROUP BY 1, 2
  )
  SELECT r.enrolment_id, r.rule_id,
    coalesce(s.required,0), coalesce(s.held,0), coalesce(s.attended,0),
    coalesce(ph.required,0), coalesce(ph.done,0), coalesce(tk.required,0), coalesce(tk.done,0),
    coalesce(ph.missing,'{}'), coalesce(tk.missing,'{}'),
    ( ((r.pct > 0 AND coalesce(s.required,0) > 0) OR coalesce(ph.required,0) > 0 OR coalesce(tk.required,0) > 0)
      AND (r.pct = 0 OR (coalesce(s.required,0) > 0 AND s.held = s.required AND s.attended * 100 >= r.pct * s.required))
      AND coalesce(ph.done,0) = coalesce(ph.required,0)
      AND coalesce(tk.done,0) = coalesce(tk.required,0) )
  FROM r LEFT JOIN s USING (enrolment_id, rule_id) LEFT JOIN ph USING (enrolment_id, rule_id) LEFT JOIN tk USING (enrolment_id, rule_id)
$$;
```

**`apply_programme_completion(p_enrolment uuid, p_check_lapse boolean) RETURNS int`** (plpgsql):
1. **Lock.** `SELECT pe.id, pe.programme_id, pe.status, coalesce(ap.user_id, t.user_id) AS person_user FROM programme_enrolments pe LEFT JOIN ascend_participants ap ... LEFT JOIN teachers t ... WHERE pe.id = p_enrolment FOR NO KEY UPDATE OF pe SKIP LOCKED`.
   - **Not found:** return 0. Either the enrolment is gone, or another writer holds it. That writer's own trigger, or the nightly sweep, comes back to it.
   - **`NO KEY UPDATE`** does not conflict with the `KEY SHARE` taken by FK checks (phase rows). **`SKIP LOCKED`** means this never waits, so it cannot deadlock with the `FOR SHARE` that marks and attempts take (`_post/022`).
2. **Loop** over `completion_rule_status(ARRAY[p_enrolment], now())` joined to its active rules, ordered `closes_enrolment, id`.
3. **Lapse, when `p_check_lapse`:**
   - for this enrolment's live `auto` row of the rule: set `lapsed_at = coalesce(lapsed_at, now())` when not met, or `NULL` when met;
   - only on a change, `INSERT INTO audit_log (action, entity_type, entity_id, metadata)` with `'programme_enrolment.completion_lapsed'` or `'programme_enrolment.completion_restored'`, `'programme_enrolment'`, `p_enrolment::text`, `{ruleId, figures}`. There is no `user_id` (system).
4. **Skip** this rule when:
   - it is not met;
   - the enrolment status is not `active` (paused, closed);
   - `person_user` holds `programme_admin` or `super_admin`: an administrator's own enrolment is completed by another administrator (no self-completion);
   - **any** row exists for (enrolment, rule), live or revoked: completed once per rule; a revoked completion is never re-recorded automatically.
5. **Record:**
   - `INSERT INTO enrolment_completions (enrolment_id, programme_id, rule_id, method, closed_enrolment, evidence) VALUES (..., 'auto', closes, jsonb figures) ON CONFLICT ("enrolment_id", coalesce(rule_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE revoked_at IS NULL DO NOTHING`;
   - audit `'programme_enrolment.completed_automatically'` with `{ruleId, closedEnrolment, evidence}`.
6. **Close, when the rule closes enrolments:** `UPDATE programme_enrolments SET status = 'completed', ended_on = (now() AT TIME ZONE 'Asia/Kolkata')::date, status_changed_at = now(), status_changed_by_user_id = NULL, status_reason = NULL, updated_at = now() WHERE id = p_enrolment`, then stop evaluating closing rules for it.

**`completion_recheck()`**, the trigger function (plpgsql, returns NULL):
1. Return at once when `NOT EXISTS (SELECT 1 FROM completion_rules WHERE active)`. That is the release state, so the cost is near zero.
2. Find the enrolment (branch on `TG_OP` for `NEW` or `OLD`):
   - `rtt_attendance`: `enrolment_id`, or for a teacher-keyed mark the teacher's RTT enrolment (`programme_id = RTT AND teacher_id = ... ORDER BY (status = 'active') DESC LIMIT 1`);
   - `assignment_submissions` and `enrolment_phases`: `enrolment_id`;
   - `programme_enrolments`: `NEW.id`.
3. Deduplicate per transaction: `k := 'gml.completion_' || replace(id::text,'-','')`. If `current_setting(k, true) = '1'`, return; else `set_config(k,'1',true)`.
4. `BEGIN PERFORM apply_programme_completion(id, true); EXCEPTION WHEN OTHERS THEN RAISE WARNING '[completion] enrolment % not evaluated: %', id, SQLERRM; END;`. The writer's own save never fails because of completion.

**Triggers** (each a `DROP TRIGGER IF EXISTS` first):
```sql
CREATE CONSTRAINT TRIGGER completion_recheck_attendance AFTER INSERT OR UPDATE OR DELETE ON public.rtt_attendance
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.completion_recheck();
CREATE CONSTRAINT TRIGGER completion_recheck_submission AFTER INSERT OR UPDATE OF status ON public.assignment_submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.completion_recheck();
CREATE CONSTRAINT TRIGGER completion_recheck_phase AFTER INSERT OR UPDATE OR DELETE ON public.enrolment_phases
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.completion_recheck();
CREATE CONSTRAINT TRIGGER completion_recheck_enrolment AFTER UPDATE OF status, cohort_id ON public.programme_enrolments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status = 'active' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.cohort_id IS DISTINCT FROM NEW.cohort_id))
  EXECUTE FUNCTION public.completion_recheck();
```
They fire at **commit**, inside the writer's own transaction. That covers the trainer and admin sheets, the `rtt-attendance` and `enrolment-phases` grids and CSV, approvals decisions (area 2's trainer reviewers too), no-review submissions, and raw SQL. No application write path needs a call.

**Reopening revokes the closing record.** `programme_enrolment_reopen_revokes()` runs AFTER UPDATE OF status FOR EACH ROW WHEN `(OLD.status = 'completed' AND NEW.status <> 'completed')`. It updates `enrolment_completions` with `revoked_at = now()`, `revoked_by_user_id = NEW.status_changed_by_user_id`, and `revoke_reason = coalesce(nullif(btrim(NEW.status_reason),''), 'status changed from completed')`, `WHERE enrolment_id = NEW.id AND closed_enrolment AND revoked_at IS NULL`. It writes an `audit_log` row `programme_enrolment.completion_revoked` for each. This catches a grid reopen (T2-07 requires the fresh reason there). The app's revoke (below) revokes first, so it finds nothing.

**Rule activation.** `completion_rule_activated()` is a constraint trigger AFTER UPDATE OF active ON completion_rules, DEFERRABLE INITIALLY DEFERRED, WHEN `(NEW.active AND NOT OLD.active)`. It calls `programme_completion_sweep(NULL, NEW.id)`. Turning a rule on in the grid completes everyone who already meets it at that commit. The cohort page showed beforehand who that would be (below).

**The sweep.** `programme_completion_sweep(p_cohort uuid DEFAULT NULL, p_rule uuid DEFAULT NULL) RETURNS int` takes every `active` enrolment in scope of an active rule (narrowed to the cohort or rule), `ORDER BY id`, and runs `apply_programme_completion(id, false)` in `BEGIN ... EXCEPTION ... END`.
- It does not check lapses: changing a rule never flags people completed under the old one. Lapses come only from corrections to her own records.
- It is called by the nightly worker job (time passing: a required session's date goes by with no write), the cohort page's "Check completion now", and rule activation.

**Closing the file.**
- `REVOKE EXECUTE ... FROM PUBLIC` on all six functions.
- A self-check `DO` block: the 6 triggers exist (`pg_trigger`) and `completion_rule_status` returns no rows for an empty array. Then `RAISE NOTICE '[_post/024] completion rules installed'`.

**The nightly sweep wiring.**
- `packages/db/src/scripts/completion.ts` (new) has `export async function sweepProgrammeCompletion(db = getDb()): Promise<number>`, which runs `SELECT public.programme_completion_sweep() AS n`. `packages/db/package.json` gets the export `"./scripts/completion"`.
- `apps/worker/src/index.ts`, in the `deleteOldNotifications` arm (`:152-166`): `const c = await sweepProgrammeCompletion(db); log.info("completion: sweep", { recorded: c })`. It is idempotent, so a retry is harmless.

### 4.4 App changes

**`lib/programmes/completion.ts`:**
- `completionStatus(db, enrolmentIds, now)` returns `Map<enrolmentId, RuleStatus[]>`. One query joins `completion_rule_status(...)` to `completion_rules` (label, active, closes, pct), the names of the missing phases and tasks, and the live or latest `enrolment_completions` row (method, `completed_on`, reason, `lapsed_at`, revoked).
  ```ts
  type RuleStatus = { ruleId; label; active; closesEnrolment; minAttendancePct;
    sessions: { required; held; attended }; phases: { required; done; missing: string[] }; tasks: { required; done; missing: string[] };
    met: boolean; completion: { id; method: "auto"|"admin"; completedOn; reason: string|null; lapsedAt: Date|null } | null; revokedBefore: boolean; ownAdmin: boolean };
  ```
- **`recordCompletion`:**
  - the reason is required for both outcomes (`reason_required`);
  - an optional `ruleId`;
  - inside the existing transaction, after the status update, `INSERT enrolment_completions (method 'admin', reason, recorded_by actor, rule_id = input.ruleId ?? the applicable closing rule's id (active or not) ?? NULL, closed_enrolment = outcome === 'completed', evidence = indicators and figures)`;
  - `not_completed` writes no completion row (status only, as today);
  - a 23505 on `enrolment_completions_live_uq` means it is already recorded, and returns `not_open`;
  - **a cycle (non-closing `ruleId`):** the enrolment must be `active`; no status change; the audit row `programme_enrolment.cycle_completion_recorded`.
- **New `revokeCompletion(db, actor, { completionId, reason })`:**
  1. Admin only; the reason is required.
  2. `own_request` when the person's login is the actor.
  3. In a transaction: the enrolment `FOR UPDATE`, then the completion `FOR UPDATE`; it must be live (`not_live`).
  4. Set `revoked_at`, `revoked_by` and `revoke_reason`.
  5. If `closed_enrolment` and the status is `completed`, reopen: `status 'active'`, `ended_on NULL`, `status_reason = reason`, `status_changed_by = actor`. A 23505 on the open unique index answers `other_open`.
  6. `recordAuditTx('programme_enrolment.completion_revoked')`.
  - After a revocation, automatic completion never records that rule for her again (decision J7).
- **New `recheckCompletion(db, cohortId)`:** `SELECT public.programme_completion_sweep(${cohortId}, NULL)`.
- **`completionIndicators`** is unchanged. It still shows the consent warning and the old flag-based warnings, now labelled "warnings".

**`admin/programmes/cohorts/[id]/actions.ts`:**
- `completionAction` reads an optional `ruleId` (`isUuid`). The reason input is required for both buttons (the page marks it `required`).
- New `revokeCompletionAction` (`requireRole`, `completionId` and `reason`).
- New `recheckAction` (`requireRole`, then `recheckCompletion` and `?done=rechecked`).

**`admin/programmes/cohorts/[id]/page.tsx`:**
- after the name, the designation (H);
- for each enrolment, under the existing line and for each `RuleStatus`, a block (`data-rule-id`, `data-met`, `data-active`):
  - "Required sessions attended: a of n (p%), at least m% needed", plus pending ("2 required sessions are still to be held");
  - phases x of y; tasks x of y;
  - "Still needed: Phase 2, School improvement plan";
  - inactive and met: "Meets the requirements: completed automatically once the rule is turned on" (the dry run);
  - `ownAdmin`: "An administrator's own enrolment is completed by another administrator";
  - a live completion: "Completed automatically on D", or "Recorded as completed on D: reason". When lapsed: the warning plus a Revoke form (reason required). For a live row, the Revoke form;
  - for an active non-closing rule (RTT cycle) with no live row: "Record cycle completion" (reason required, `ruleId`).
- the header gets a "Check completion now" button;
- the error and done sets gain `revoke_reason_required`, `not_live`, `other_open`, `rule_not_applicable`, `revoked` and `rechecked`.

**`api/admin/programmes/cohorts/[id]/report/route.ts`:** columns appended **at the end**: `designation`, `completion_rule`, `required_sessions`, `required_sessions_attended`, `required_attendance_pct`, `required_phases_done`, `required_phases`, `required_tasks_approved`, `required_tasks_rule`, `outstanding`, `completed_on`, `completion_method`.
- For an enrolment under several rules, use the closing rule, else the first. The other cycle rules' completions are joined into `completed_on` as `label: date`.
- Values come from `completionStatus` (L: the same as the page).

**`admin/db-errors.ts` (T3-07):**
- `completion_rules_rtt_cycle_check` → `dbError.completionRttCycle`;
- `completion_rules_programme_label_uq` → `dbError.completionRuleLabel`;
- `completion_rule_items_one_kind` → `dbError.completionItemOneKind`;
- `completion_rule_items_{phase,assignment,session}_uq` → `dbError.completionItemTwice`;
- `completion_rule_items_{phase,assignment,session}_fk` → `dbError.completionItemProgramme`;
- `completion_rules_cohort_fk` → `dbError.sessionCohort` (reuse);
- `enrolment_completions_enrolment_fk` → `dbError.enrolmentHasCompletion` (an enrolment delete);
- `ascend_participants_designation_check` → `dbError.participantDesignation`.
- A deleted session or task that a rule item references hits the item FK RESTRICT. Map the existing `*_session_fk` and `*_assignment_fk` RESTRICT on delete to `dbError.inCompletionRule`.

**Configuration grid (T3-07).**
- **`admin/entities/completion-rules.ts`:**
  - fields `programmeId`, `cohortId`, `label`, `closesEnrolment`, `minAttendancePct` (zod default 80, 0-100), `active` (default false);
  - `auditInTransaction: true`; `writeStamp` `createdByUserId` and `updatedAt`.
  - **`validate`:**
    - the cohort is of the programme;
    - an RTT rule cannot close enrolments (in words, before the CHECK);
    - **on activation** (`active` true and `!before?.active`): at least one item, and session items need `pct > 0`;
    - no other active **closing** rule overlaps (same programme and (either cohort NULL or the same cohort)): `validation.completionRuleOverlap {rule}`.
  - **`guardMutation`:** while `before.active`, refuse any change other than `active` and `label` (`validation.completionRuleLocked`: "Turn the rule off to change its requirements"). Delete is refused when it has completions (the FK) or is active.
- **`admin/entities/completion-rule-items.ts`:**
  - fields `ruleId`, `phaseId`, `assignmentId` and `rttSessionId`, exactly one; `fillIn` sets `programmeId` from the rule;
  - **`validate`:**
    - the parent rule is not active (create);
    - the kind fits: no phase on an RTT rule;
    - the session's or task's cohort is NULL or the rule's cohort when the rule has one;
  - `guardMutation`: the parent rule is not active (update and delete);
  - `auditInTransaction: true`.
- **`admin/registry.ts`:** `"completion-rules"` and `"completion-rule-items"` after `enrolment-phases`.
- **`admin/references.ts`:**
  - `LABELS.assignments` (title);
  - `LABELS.completion_rules` (`label`, joined with the programme name);
  - `COMPOSITE_LINKS.completion_rules: { cohortId: "cohorts" }`;
  - `COMPOSITE_LINKS.completion_rule_items: { ruleId: "completion_rules", phaseId: "phases", assignmentId: "assignments", rttSessionId: "rtt_sessions" }`.
- A CSV can name the rule, phase, task and session by their labels.

**Displays (T3-08):**
- **`programmes/page.tsx` (participant):** per enrolment, the same block, read only. She sees her own figures and outstanding items, and "Completed on D", with no method shown and no revoke. It is owner-resolved through `participantProgress`.
- **`admin/programmes/participants/[id]/page.tsx`:** the enrolments section shows each enrolment's completion line (status, date, method).
- **`lib/programmes/participation.ts` and `repo/teacher/[id]/page.tsx`:** RTT cycle completions under her RTT enrolment ("RTT cycle 2026-27: completed on D").

**Integration branch.**
- `lib/programmes/panel.ts`'s "completions" counts `status = 'completed'`, so automatic closures count as they should.
- RTT cycle completions do not change status and are not counted as programme completions (RTT is continuing).
- No change there beyond L.

### 4.5 Authorization and bypass routes

| Path | Rule |
|---|---|
| The automatic writer | SQL only. Never for an administrator's own enrolment; only `active` enrolments; once per rule |
| `recordCompletion`, `revokeCompletion` | Admin roles plus `own_request` plus a reason (lib); the actions call `requireRole` |
| Grid Status column (`programme-enrolments`) | Area 2's T2-07: actor-aware `validate` refuses one's own status change; a fresh reason is required into or out of an outcome. A reopen revokes the completion record (trigger) |
| Grid and CSV of rules and items | Admin roles; locked while active; audited in the write |
| Evidence tables (marks, phases, attempts) | Their own rules (areas D and E); every write re-evaluates through the triggers |
| Participant | Reads her own status; nothing she can write completes her except through reviewed or marked evidence. The admin-login exclusion covers an admin who is also a participant |
| Certification | No code path writes `certifications` from completion (governance) |

### 4.6 Tests

**New: `tests/behaviour/completion-rules-sql.test.ts`** (T3-02, SQL on real Postgres):
- **"met"** for each requirement kind:
  - cancelled sessions excluded;
  - a future required session blocks ("pending");
  - another cohort's session or task does not apply;
  - the boundaries: 4/5 = 80% met, 3/4 = 75% not, 7 sessions need 6;
  - excused counts as not attended;
  - `exempt` counts as done;
  - a no-review task submitted counts; review-needed submitted does not; approved does;
  - an inactive listed task stays required;
  - an RTT rule with teacher-keyed marks;
  - an empty rule is never met; `pct > 0` with no applying sessions is not met.
- **Triggers:**
  - with no active rule, nothing happens (and a mark costs no completion query: `pg_stat_user_functions` calls = 0 for `apply_programme_completion`);
  - an active rule plus the last mark, approval or phase write completes the enrolment at commit (a closing rule sets the status, `ended_on` and the audit row; a non-closing rule writes only the completion row);
  - a rolled-back writer records nothing;
  - paused is not completed;
  - an admin-login participant is not completed;
  - completed once per rule (the sweep run twice adds nothing; two concurrent connections committing the last two marks give exactly one row);
- **No deadlock:** a mark on enrolment X held open in connection A while B approves X's task and commits. Neither aborts; B's evaluation skipped X (`SKIP LOCKED`), and A's commit, or the sweep, completes it.
- **Lapses:**
  - a correction after completion (present to absent) sets `lapsed_at` and writes `completion_lapsed`, and the status stays `completed`;
  - correcting back clears it and writes `completion_restored`;
  - changing a rule's items (after turning it off) and running the sweep sets no lapse.
- **Reopen:** a grid-style `UPDATE status = 'active'` with `status_changed_by` revokes the live closing row, with an audit row, and auto never re-records it.
- **Activation:** an `UPDATE completion_rules SET active = true` completes the existing met enrolments at commit.
- **CHECKs:** the RTT closing CHECK refuses; the one-kind CHECK refuses.
- **A failure inside `apply_programme_completion`** (simulate by revoking SELECT on a table in a rolled-back session, or by forcing an error through a test-only rule) does not fail the writer's commit.

**New: `tests/behaviour/programme-auto-completion.test.ts`** (T3-06, through the app):
- **the cohort page:**
  - the dry-run text for an inactive met rule;
  - the figures and outstanding names in en, hi and bo;
  - the ownAdmin sentence;
- **completion through the app's write paths:** the trainer sheet and the admin `rtt-attendance` grid and CSV, the `enrolment-phases` grid and CSV, and the approvals decision. Each completes the enrolment, and the cohort page, the participant page and the cohort CSV show the same date, method and figures;
- **Revoke:**
  - the reason is required;
  - `own_request`;
  - the enrolment is reopened, and then completed by hand with a reason;
  - `other_open` when she is open elsewhere;
- **recordCompletion:**
  - completed without a reason is refused;
  - with a reason it writes an `admin` row;
  - a second record is refused;
- **an RTT cycle rule:**
  - completes, and the enrolment stays active;
  - a second cycle rule completes separately;
  - "Record cycle completion" works for a non-met teacher with a reason;
  - the teacher's profile card lists both;
- "Check completion now" completes a time-passed case;
- the worker's daily job calls the sweep (unit, with a stubbed db, via `_worker.ts`).

**New: `tests/behaviour/admin-completion-rules.test.ts`** (T3-07):
- grid and CSV create of rules and items;
- the default 80;
- an RTT closing rule refused in words;
- activation without items refused;
- the overlap refused;
- an active rule's items and fields locked, with `active` and `label` editable;
- a session or task in a rule cannot be deleted (in words);
- every save audited in the transaction;
- non-admins refused;
- the en, hi and bo sentences.

**Changed:**
- `tests/behaviour/programme-completion.test.ts:73`: `act({ enrolmentId: dolma, outcome: "completed" })` now redirects `error=reason_required`. Add `reason: "Met the requirements"` and assert an `admin` row in `enrolment_completions`. `:82` stays `not_open`.
- `tests/behaviour/programme-completion.test.ts:88-121` (CSV): the header still starts `name,status,sessions_held,attended`; add an assertion on the new trailing columns.
- `tests/behaviour/teacher-participation.test.ts`: the cycle completions list.
- `programmes-participant.test.ts`: her completion block.
- `admin-programme-enrolments.test.ts`: owned by area 2's T2-07 (the self-rule). Add here only "deleting an enrolment with a completion row is refused in words" (T3-06, after T2-07; strictly sequenced).

**Governance:** `tests/governance/test_189_completion_rules.test.mjs`:
- `apps/worker/src/index.ts` calls `sweepProgrammeCompletion`;
- `lib/programmes/completion.ts` has no `certifications` reference;
- `recordCompletion` returns `reason_required` for any missing reason (a regex on the guard);
- `_post/024` revokes EXECUTE for its functions and declares the constraint triggers DEFERRABLE.

**E2E (T3-10):**
- `seed_demo.ts` creates an **inactive** rule "ASCEND 0.1 completion" (closing, 80%), with items: Phase 1; Webinar 1, Webinar 2 and the in-person day; the School improvement plan. These are demo data only; no migration seeds a rule.
- `03-ascend:373-438`:
  - the superadmin sees Tashi's block "Still needed: ..." and the dry-run line is absent (she does not meet it);
  - the superadmin types a reason and records completion;
  - the CSV row adds `completion_method: "admin"`;
  - the Home and reports figures are unchanged.
- `05-admin` adds:
  - progadmin turns the rule on in the grid; the cohort page shows "Automatic completion" text;
  - on a disposable copy cohort: a participant who meets it is completed automatically on approving her task;
  - progadmin revokes it with a reason.

### 4.7 Risks, concurrency, upgrade, rollback

- **Commit-time work on every mark, attempt and phase write.**
  - It returns immediately while no rule is active (the release state). With rules, the cost is one evaluation per touched enrolment per transaction (deduplicated).
  - A 1,000-row attendance CSV evaluates at most 1,000 enrolments at commit, a few seconds.
- **`SKIP LOCKED` can miss an evaluation** when two writers commit on the same enrolment at the same instant. The nightly sweep and "Check now" catch it. Residual: a completion may appear up to a day late in that rare case.
- **Activation in the grid runs the scope's sweep inside that save.** For RTT with every teacher enrolled (area A), that is about 2,000 evaluations, seconds. Acceptable for a rare admin action. The page says so.
- **Surprise closures.**
  - Rules start inactive.
  - The cohort page shows the dry run.
  - Activation is audited (grid).
  - Every automatic completion is audited with its evidence and is revocable with a reason.
  - A revoked one never comes back automatically.
- **Upgrade.**
  - 0052 only creates tables. Its FKs take a brief `SHARE ROW EXCLUSIVE` on `programmes`, `cohorts`, `phases`, `assignments`, `rtt_sessions`, `programme_enrolments` and `users` under a 5 s lock timeout.
  - `_post/024` creates functions and triggers. The triggers take a brief `SHARE ROW EXCLUSIVE` on the four evidence tables. It changes no rows.
  - Run in the release window (the DB-2 lane rule). Rehearse on a restored dump: no rule exists, so a sample write must record nothing.
- **Rollback floor.**
  - An image older than this release still works: the triggers keep completing in SQL, and it simply does not show completion rows.
  - Its `recordCompletion` writes no completion row. Its grid reopen still revokes through the trigger.
  - Its grid deletion of an enrolment with completion rows hits an unmapped FK message.
  - Floor: no image older than this release once any rule is active.
- **`demo` purge.** `packages/db/src/scripts/purge_demo_data.ts:487-491` must `DELETE FROM enrolment_completions WHERE enrolment_id IN (...)` before the enrolments (FK RESTRICT; the DB-4 precedent). Test fixtures that create enrolments under an active rule `f.defer` the cleanup of `enrolment_completions`.

### 4.8 Decisions

1. **Explicit rule items** (phase, task or session) rather than flags on those tables. A flag cannot distinguish RTT cycles over the years, and explicit lists are what "never invent the mandatory list" asks.
2. **Closing rules versus cycle rules.** RTT rules never close an enrolment (CHECK), so teachers stay eligible for later cycles. RTT cycles can require tasks and sessions; RTT phase items are refused. Quiz and lesson items are a named extension, until GML defines an RTT cycle.
3. **Attendance definition:**
   - present or late over the listed, non-cancelled sessions that apply to her cohort (RTT sessions apply programme-wide);
   - every listed session must have happened;
   - excused counts as not attended;
   - there is no late-joiner exemption.
4. **Only `active` enrolments complete automatically**: paused and closed ones never do.
5. **An administrator's own enrolment is never completed automatically.**
6. **Corrections after completion set a "lapsed" warning and never undo automatically.** An admin revokes (reopening, with a reason) or records the completion by hand. Changing a rule never flags people completed under the old one.
7. **Once per rule.** A revoked automatic completion is never re-recorded automatically; record it by hand.
8. **The admin override needs a reason** for both outcomes and writes a completion row. "Not completed" stays status only.
9. **The completion date is the date recorded (IST)**, not the date of the last event.
10. **Rules lock while active.** Turn a rule off to change it. Only one active closing rule per overlapping scope.

---

## 5. K: English consent wording and learning materials; hi/bo kept

### 5.1 Current behaviour (evidence)

- **The participant's consent block** on `/programmes` (`programmes/page.tsx:153-170`) and the upload form (`programmes/consent-upload.tsx`, `useTranslations("programmes.client.consent")`) render in the UI language from `programmes.consent.*` and `programmes.client.consent.*` (en, hi, bo).
- **The consent form itself** is GML's own document, uploaded as a PDF or photo. The app holds no consent legal text.
- **Learning materials:**
  - RTT lessons and readings are content rows in the database (authored text);
  - ASCEND content is outside the LMS (BD-3);
  - assignment instructions are typed by admins.
  - Nothing in the app translates content.
- **The language picker and help** make no "reviewed" claim (a grep of `help.json` and `home.json` finds none). `docs/product/...md` (integration) says "Hindi and Bhoti unreviewed".
- `preferred_training_language` is en or hi (`ascend.ts:33`).

### 5.2 Change (T3-08, which owns `programmes/page.tsx`)

- **Text.**
  - The consent section reads its words with `getTranslations({ locale: "en", namespace: "programmes" })`. This is supported: `i18n/request.ts:23-27` honours an explicit locale, as gate/[slug] does.
  - The section carries `lang="en"`.
- **The upload form.** `<ConsentUpload>` on this page is wrapped in `<NextIntlClientProvider locale="en" messages={{ programmes: { client: { consent: loadMessages("en").programmes.client.consent } } }}>`. `loadMessages` is in `i18n/config.ts`.
- **What stays localised:**
  - the admin participant page's upload (an admin tool);
  - the page title, navigation and every other section;
  - Home to-do labels (navigation chrome).
- **hi and bo keys** for `programmes.consent.*` and `programmes.client.consent.*` stay in the files (key parity), unrendered on this page.
- No consent legal text is added in any language.
- **Learning materials:** no change. Content is shown as authored, in English, and no machine translation exists or is added.
- **Docs.** In `specs/172-programme-foundation/release-readiness.md` (T3-11), "Known gaps" gets: "hi and bo strings are working drafts, not reviewed (GML reviewer: Tashi); consent wording is shown in English only (AP-K)". No product surface claims review.

### 5.3 Tests

- `programmes-participant.test.ts` (T3-08):
  - with `request.locale` set to `hi` and then `bo`, the `section[data-consent]` has `lang="en"` and contains "No consent form has been received from you yet" and "Send your consent form";
  - the page `<h1>` is the hi or bo title;
  - the upload form's button reads "Send" (en).
- A governance rule is not needed: one page, pinned by the behaviour test.

### 5.4 Decision

Only the participant-facing consent wording is forced to English. Admin chrome and to-do labels stay localised (functioning hi/bo, AP-K).

---

## 6. L: one set of figures on Home, cohort pages and downloads

### 6.1 Current behaviour (evidence)

- **The cohort page and the cohort CSV** both read `cohortProgress` (`cohorts/[id]/page.tsx:88`; `report/route.ts:46`). Withdrawn enrolments are listed and outside totals (`progress.ts:143-145`, `:350-391`).
- **The reports** sum the same per cohort (`lib/programmes/reports.ts:5-23`, `:89-139`).
- **The Home panel** (integration `lib/programmes/panel.ts:1-17`, `:61-87`) reads `programmeReport`, `sessionCounts` and three counts.
- **Defect:**
  - `consentWaiting` is `consent_documents WHERE status = 'received' AND programme_id = $p` (`panel.ts:66-70`);
  - a general consent (`programme_id IS NULL`), which `consents()` counts for every programme (`progress.ts:228-233`) and which `/admin/programmes/consent` lists, is therefore missing from the panel when a programme is chosen, though the figure links to that page.
- **Places.**
  - An ASCEND participant's place is her current profile's; an RTT teacher's is her current school's (`reports.ts:25-27`, `:70-87`).
  - Transfers move people between place-filtered rows by design (BQ-08 not asked).
  - Unfiltered totals do not depend on place.
- **Logins.** Role changes and login deactivation do not enter any figure: progress joins profiles and teachers, never `users`.

### 6.2 Change

- **Integration only, `lib/programmes/panel.ts:66-70`:** the consent scope becomes
  ```sql
  ... WHERE c.status = 'received' AND (${programmeId}::uuid IS NULL OR c.programme_id = ${programmeId}
         OR (c.programme_id IS NULL AND EXISTS (SELECT 1 FROM programme_enrolments e
               WHERE e.ascend_participant_id = c.participant_id AND e.programme_id = ${programmeId}))))
  ```
  The panel then counts what the linked page shows for that programme's people.
- **New figures** (rule attendance, completion date and method) come only from `completionStatus`, which reads `completion_rule_status`, on the cohort page, the participant pages and the cohort CSV. The Home panel and the reports keep status-based counts. Automatic closures set `status = 'completed'`, so "Completions" agrees everywhere.
- **Retention (G)** keeps consent status, so consent figures never shift when an original is deleted.

### 6.3 Tests

- **New, integration branch: `tests/behaviour/programme-figures-consistency.test.ts`.** One world: a tracking programme with cohorts C1 and C2, participants A-D, held sessions, a general consent for B, an RTT teacher T, and a closing rule. After each step it asserts, for programme P and for "all":
  - panel `activeEnrolments` = sum of reports "Active" = count of cohort-page rows with an `active` chip;
  - `completions` likewise;
  - panel `attended` and `possible` = sum of reports = sum of cohort-page totals = sum of cohort CSV `attended` (and of `sessions_held` × counted rows);
  - `consentWaiting` = rows on `/admin/programmes/consent` whose participant is enrolled in P (or all).

  The steps:
  1. the baseline;
  2. withdraw B from C1 and enrol B in C2;
  3. A's profile school moves to another zone: the unfiltered figures are unchanged, and the zone-filtered reports follow the new zone;
  4. C's login goes from member to teacher, and D's login is deactivated: unchanged;
  5. A meets the rule and is completed automatically: Completions +1 everywhere;
  6. A's completion is revoked: back;
  7. T is transferred (school change): the RTT rows' unfiltered figures are unchanged and the zone filter follows the current school;
  8. an original consent is deleted under G with the gate on: consent figures unchanged.
- **Changed, integration branch: `tests/behaviour/dashboard-programmes.test.ts:358-407`** ("every figure equals a count from the tables") adds a general received consent and expects it in `consentWaiting` under its participant's programme. This lands after area 2's T2-10 on that file.

### 6.4 Decision

Place attribution stays "current place" (as built). Historical place snapshots remain BQ-07 and BQ-08, not asked for. The reconciliation is about equal definitions across surfaces, which is what AP-L asks.

---

## 7. i18n keys (all in en, hi, bo; hi and bo use the same ICU arguments and plural forms)

| File | Keys (en text) |
|---|---|
| `admin.json` | `cohort.error.reason_required` (**value change**: "Write the reason for this outcome."); `cohort.rule.heading` "Completion requirements: {rule}"; `cohort.rule.off` "Automatic completion is off for this rule; this shows what it would decide."; `cohort.rule.attendance` "Required sessions attended: {attended} of {required} ({pct}%), at least {min}% needed"; `cohort.rule.pending` "{count, plural, one {# required session is} other {# required sessions are}} still to be held"; `cohort.rule.phases` "Required phases done: {done} of {required}"; `cohort.rule.tasks` "Required tasks done: {done} of {required}"; `cohort.rule.outstanding` "Still needed: {items}"; `cohort.rule.met` "All requirements met"; `cohort.rule.wouldComplete` "Meets the requirements: completed automatically once the rule is turned on"; `cohort.rule.ownAdmin` "An administrator's own enrolment is completed by another administrator"; `cohort.rule.revokedBefore` "A completion under this rule was revoked: record any new one by hand"; `cohort.completion.auto` "Completed automatically on {date}"; `cohort.completion.admin` "Recorded as completed on {date}: {reason}"; `cohort.completion.cycle` "{rule}: completed on {date}"; `cohort.completion.lapsed` "The requirements are no longer met (since {date}). Revoke the completion, or record it by hand with a reason."; `cohort.completion.revoke` "Revoke completion"; `cohort.completion.revokeReason` "Why it is revoked"; `cohort.completion.recordCycle` "Record cycle completion"; `cohort.recheck` "Check completion now"; `cohort.done.revoked` "Completion revoked."; `cohort.done.rechecked` "Completion checked."; `cohort.error.revoke_reason_required` "Say why the completion is revoked."; `cohort.error.not_live` "That completion was already revoked."; `cohort.error.other_open` "She has another open enrolment in this programme: close it before reopening this one."; `cohort.error.rule_not_applicable` "That rule does not apply to this enrolment."; `consent.retention.*` (link "Retention", metaTitle, title "Consent form retention", intro, gateOff, gateOn, summary `{due, plural, =0 {No originals are due for deletion.} one {# original is due for deletion.} other {# originals are due for deletion.}}`, columns.{participant,programme,status,ended,deleteAfter,state}, state.{due "Due", notYet "Due on {date}", participating "Still taking part", neverEnrolled "Not enrolled in this programme: kept until someone decides"}, confirm "Delete these originals for good", delete `{count, plural, one {Delete # original} other {Delete # originals}}`, done.deleted "Originals deleted. Remove them from the disaster-recovery copy too (see the runbook).", error.{gate_closed, confirm, forbidden, none}); `consent.originalDeleted` "Original deleted on {date}"; `onboarding.*` (metaTitle, title "Onboard participants", intro, format, required, sample, sampleDownload, cohort, chooseCohort, file, submit, sending, limit "At most {max} rows in one file", activation "New logins have no password anyone knows. When you hand one over, set a first password on Users; the person must change it at first sign-in.", summary "{created} created, {linked} linked, {enrolled} enrolled, {unchanged} unchanged, {errors} with errors", outcome.{created_login, created_profile, linked, enrolled, unchanged}, error.{emailOrPhone, emailInvalid, repeatsLine "Repeats line {line}", loginOtherKind, loginInactive, profileInactive, profileHasOtherLogin, emailBelongsToOther, ambiguousName, otherOpenEnrolment "Already enrolled in {cohort}", authOrphan, authFailed, passwordColumn, tooManyRows, noRows, unknownColumn "Unknown column {column}", cohortNotTracking}, report.{download, line, name, email, outcome, message}); `ascendParticipant.login.neverSignedIn` "Has never signed in"; `ascendParticipant.login.setPassword` "Set a first password on Users"; `programmes.onboardLink` "Onboard participants" (the overview header) |
| `adminData.json` | `entities.ascend-participants.columns.designation` "Designation", `fields.designation`, `help.designation` "Her position in her own words (Headmaster, ZEO, ZRP, Principal, DIET Coordinator ...). It never gives or limits access."; **remove** `columns.designationId`, `help.designationId`, `entities.designations.*`; `entities.completion-rules.{label "Completion rules", columns.{programmeId,cohortId,label,closesEnrolment,minAttendancePct,active}, help.{closesEnrolment, minAttendancePct "0 = attendance is not a requirement. 80 by default.", active "Off until you turn it on. Each cohort page first shows who it would complete."}}`; `entities.completion-rule-items.{label "Completion requirements", columns.{ruleId,phaseId,assignmentId,rttSessionId}, help.*}`; `validation.{completionRuleNoItems, completionRuleSessionsNeedAttendance, completionRuleOverlap "Another active rule already completes these enrolments: {rule}", completionRuleLocked "Turn the rule off to change its requirements", completionItemRuleActive, completionItemOneKind, completionItemCohort, completionItemRttPhase "RTT does not record phases per enrolment"}`; `dbError.{completionRttCycle, completionRuleLabel, completionItemOneKind, completionItemTwice, completionItemProgramme, enrolmentHasCompletion, inCompletionRule, participantDesignation}` |
| `programmes.json` | `completion.{heading "Completion", attendance, pending, phases, tasks, outstanding, met, completedOn "Completed on {date}", cycle "{rule}: completed on {date}"}` (the same arguments as admin); `consent.originalDeleted` "The original form was deleted on {date} under the retention policy; its verification is kept."; `profile.designationForm.{label, save, saved "Your designation is saved.", invalid "Write 2 to 120 characters, or leave it empty.", inactive}` |
| `repo.json` | `teacher.cycleCompleted` "{rule}: completed on {date}" |

The **governance and parity tests** of the locale files must stay green: same keys in all three, ICU arguments matched. Removed keys go from all three.

---

## 8. Cross-area coordination (⚠)

| Shared file | Other owner | Order |
|---|---|---|
| `lib/training/attendance.ts` | Area 2 T2-02 | T3-03's two-line designation edit lands after T2-02 |
| `lib/documents.ts` | Area 2 T2-03 (evidence branch); G-other (replacement correction) if any | T3-04's consent-branch line lands after T2-03 |
| `admin/db-errors.ts`, `i18n/*/adminData.json` | Area 2 T2-01, T2-05, T2-07, T2-08 | T3-00 and T3-07 after T2-08 |
| `admin/entities/programme-enrolments.ts`, `admin/access.ts`, `admin/types.ts`, `csv.ts` | Area 2 T2-07 | Not touched here |
| `tests/behaviour/admin-programme-enrolments.test.ts` | Area 2 T2-07 | T3-06's one test after T2-07 |
| `packages/db/src/scripts/seed_demo.ts`, `tests/e2e/03,05` | Area 2 T2-11; area A (RTT enrolment backfill) | T3-10 after T2-11 and area A's seed edit |
| `dashboard-programmes.test.ts`, `home.json` (integration) | Area 2 T2-10 | T3-09 after T2-10 |
| `docs/audit-actions.md` | Area 2 T2-02 | T3-03 to T3-06 after T2-02 |
| `release-readiness.md` | Area 2 T2-07 | T3-11 after T2-07 |
| Numbered and `_post` migration numbers, `catalog-expected.json`, `meta/_journal.json` | Areas A and 2 | Renumber at merge; regenerate snapshots in merge order; `--write-expected` once at the end |
| RTT enrolments for RTT cycle rules | Area A | J's RTT path needs A's backfill to be useful; nothing breaks without it |

---

## 9. Task breakdown

**Rules:**
- Each task owns its files.
- A file in two tasks is strictly sequenced: (1st), (2nd).
- Locale JSON files belong to T3-00; later tasks do not edit them (a text fix goes back to T3-00's owner as a sequenced follow-up).
- Branch `feat/programme-foundation`, except T3-09 (integration).

| Task | Model | Owns (files) | Depends on | Acceptance |
|---|---|---|---|---|
| **T3-00** i18n keys | Sonnet | `i18n/locales/{en,hi,bo}/admin.json`, `adminData.json`, `programmes.json`, `repo.json` (every key in §7, removals included) | ⚠ area 2's last edit of `adminData.json` and `programmes.json` | Locale parity and ICU tests green; typecheck green |
| **T3-01** Schema: designation text, consent retention columns | **Opus** | `packages/db/src/migrations/0051_ascend_records.sql`, `meta/0051_snapshot.json`, `meta/_journal.json` (1st), `_post/023_designation_text.sql`, `packages/db/src/schema/ascend.ts`, `packages/db/scripts/catalog-check.ts` (1st: `designationsNotCarriedOver`), `catalog-expected.json` (1st), `tests/behaviour/ascend-records-schema.test.ts` (new) | ⚠ migration order with A and 2 | Fresh migrate twice (the second applies nothing); `upgrade-check.sh origin/main` PASS; catalog PASS, invariant 0; test_182 green; the backfill test green |
| **T3-02** Schema and SQL: completion rules | **Opus** | `0052_completion_rules.sql`, `meta/0052_snapshot.json`, `meta/_journal.json` (2nd), `_post/024_completion_rules.sql`, `packages/db/src/schema/completion.ts` (new), `schema/index.ts`, `packages/db/src/scripts/completion.ts` (new), `packages/db/package.json`, `packages/db/src/scripts/purge_demo_data.ts`, `catalog-check.ts` (2nd: `completionsLiveTwice`), `catalog-expected.json` (2nd), `tests/behaviour/completion-rules-sql.test.ts` (new), `tests/behaviour/seed-after-purge.test.ts` (if it lists purge order) | T3-01 | §4.6 SQL cases green, including the deadlock, double-commit and rollback cases; migrate twice; upgrade check PASS; catalog PASS; the purge suite green |
| **T3-03** H app | Sonnet | `admin/entities/ascend-participants.ts` (1st), `admin/entities/designations.ts` (delete), `admin/registry.ts` (1st), `lib/programmes/participant.ts`, `admin/programmes/participants/[id]/page.tsx` (1st), `programmes/profile/page.tsx`, `programmes/profile/actions.ts` (new), `lib/training/attendance.ts` (⚠ after T2-02), `docs/audit-actions.md` (1st), `tests/behaviour/admin-ascend-participants.test.ts`, `admin-ascend-participant-detail.test.ts`, `programmes-participant.test.ts` (1st), `staff-pii-projection.test.ts` | T3-00, T3-01 | §2.4 green; the grid, CSV, profile and roster show the text; the self-edit is audited without values |
| **T3-04** G retention | **Opus** | `lib/consent-retention.ts` (new), `admin/programmes/consent/retention/page.tsx` and `actions.ts` (new), `admin/programmes/consent/page.tsx`, `lib/documents.ts` (consent branch, ⚠ after T2-03), `.env.example`, `docker-compose.yml`, `README-deploy.md`, `docs/operations.md` (1st), `docs/audit-actions.md` (2nd), `tests/behaviour/consent-retention.test.ts` (new), `tests/governance/test_187_consent_deletion_gated.test.mjs` (new) | T3-00, T3-01, T3-03 (audit doc order) | §1.4 green; with the gate unset nothing can be deleted by any path; a deleted original answers 410 and keeps "verified" |
| **T3-05** I onboarding | **Opus** | `lib/accounts.ts` (new), `admin/users/actions.ts`, `lib/programmes/onboarding.ts` (new), `admin/programmes/onboarding/page.tsx`, `actions.ts`, `onboarding-form.tsx` (new), `admin/programmes/page.tsx`, `admin/entities/ascend-participants.ts` (2nd: export `normalisePhone`), `admin/programmes/participants/[id]/page.tsx` (2nd: never signed in), `docs/operations.md` (2nd: onboarding and handover runbook), `docs/audit-actions.md` (3rd), `tests/governance/test_172_admin_user_management.test.mjs`, `tests/governance/test_188_onboarding_no_passwords.test.mjs` (new), `tests/behaviour/ascend-onboarding.test.ts` (new) | T3-00, T3-03, T3-04 (docs order) | §3.5 green, including concurrency, failure rollback and no-secret search; existing user, link and initial-password suites green |
| **T3-07** J configuration grid and DB sentences | Sonnet | `admin/entities/completion-rules.ts`, `admin/entities/completion-rule-items.ts` (new), `admin/registry.ts` (2nd), `admin/references.ts`, `admin/db-errors.ts` (⚠ after T2-08), `tests/behaviour/admin-completion-rules.test.ts` (new) | T3-00, T3-02, T3-03 (registry) | §4.6 grid cases green; every new constraint has a sentence in en, hi and bo (`admin-db-errors-*` pattern) |
| **T3-06** J core app | **Opus** | `lib/programmes/completion.ts`, `admin/programmes/cohorts/[id]/actions.ts`, `cohorts/[id]/page.tsx`, `api/admin/programmes/cohorts/[id]/report/route.ts`, `apps/worker/src/index.ts`, `docs/audit-actions.md` (4th), `tests/behaviour/programme-completion.test.ts`, `tests/behaviour/programme-auto-completion.test.ts` (new), `tests/behaviour/admin-programme-enrolments.test.ts` (one test, ⚠ after T2-07), `tests/governance/test_189_completion_rules.test.mjs` (new) | T3-02, T3-05 (docs order), T3-07 | §4.6 app cases green; the cohort page, the CSV and the participant view agree; the reason is required; revoke and recheck work; the worker sweep is wired |
| **T3-08** J, K and G displays | Sonnet | `programmes/page.tsx`, `admin/programmes/participants/[id]/page.tsx` (3rd), `lib/programmes/participation.ts`, `repo/teacher/[id]/page.tsx`, `tests/behaviour/programmes-participant.test.ts` (2nd), `tests/behaviour/teacher-participation.test.ts` | T3-04, T3-05, T3-06 | The participant sees her completion block and the deleted-original note; the hi and bo pages show the consent block in English with `lang="en"`; the teacher card lists cycle completions |
| **T3-09** L on integration | Sonnet | On `integration/redesign-programmes`, after merging feat: `lib/programmes/panel.ts`, `tests/behaviour/dashboard-programmes.test.ts` (⚠ after T2-10), `tests/behaviour/programme-figures-consistency.test.ts` (new) | T3-03 to T3-08 merged to feat, then the integration merge | §6.3 green on integration; all integration behaviour suites green |
| **T3-10** Seed, E2E, demo docs | Sonnet | `packages/db/src/scripts/seed_demo.ts` (⚠ after T2-11 and area A), `tests/e2e/03-ascend.spec.ts`, `05-admin.spec.ts`, `docs/demo/DEMO-SCRIPT.md`, `docs/demo/RUNBOOK.md` (on integration, ⚠ after T2-11) | T3-09 | E2E passes twice from `scripts/demo/up.sh --reset` on integration |
| **T3-11** Spec docs | Sonnet | `specs/172-programme-foundation/release-readiness.md` (⚠ after T2-07), `tasks.md`, `readiness-report.md`, `test-evidence.md` | T3-10 | Ledger rows name commits and tests. Behaviour notes cover: the reason is required; automatic completion is off until a rule is turned on; the designation is free text; the retention gate; onboarding activation |

**Opus tasks:**
- T3-01 and T3-02: migrations, triggers and historical data;
- T3-04: irreversible deletion, legal gate and privacy;
- T3-05: account creation, linking and secrets;
- T3-06: the completion authority, override and revocation.

**Sonnet tasks:** T3-00, T3-03, T3-07, T3-08, T3-09, T3-10, T3-11.

**Critical path:** T3-00 and T3-01 → T3-02 → T3-07 → T3-06 → T3-08 → T3-09 → T3-10 → T3-11. In parallel: T3-03 → T3-04 → T3-05 (joins before T3-06 because of the audit doc order).

---

## 10. Open questions for the owner (do not block the build; the defaults are above)

1. **G:** after the 90 days, should the rest of the profile be minimised too (phone, Hindi name, years, training language), or only the original form (as built)?
2. **G:** a participant re-enrols after her original was deleted. Is her old verified consent still valid, or must she hand in a new one? Today the admin can upload a new one; she cannot replace a verified one herself.
3. **J:** the definition of an RTT cycle. Which tasks and sessions, whether quizzes or lessons count, and place-specific sessions. RTT cycle rules stay unconfigured until it is given.
4. **J:** should an excused absence count as attended, or be removed from the denominator? It is currently not attended, consistent with every page.
5. **J:** should late joiners be exempt from required sessions before their enrolment date? Currently not; the admin override covers it.
