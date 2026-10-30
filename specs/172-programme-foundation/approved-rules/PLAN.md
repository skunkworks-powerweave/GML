# Spec 172: implementing the owner's approvals AP-A to AP-M (integrated plan)

Integration architect's plan, 23 Oct 2026. It merges the three area designs into one schedule:
- `area1-data-identity.md` (A, B, C, M);
- `area2-delivery-reviews.md` (D, E, F, and the grid Status column);
- `area3-ascend-completion.md` (G, H, I, J, K, L).

They are in the same folder as this file. **Where this plan and an area design differ, this plan wins.** Every difference is listed in section 1. Otherwise each task builds what its area section says; the task tables point to those sections.

**Base.**
- `feat/programme-foundation` is at **6af2239** in `D:/GML/wt-docs`. That is c95b60a plus the owner's AP rows in `decisions.md`; the code is identical.
- `integration/redesign-programmes` is at **acf44b8** (`D:/GML/gml-integration`). It contains c95b60a but not 6af2239.
- `task/bq-20-proposed` is at **16d0d4b** (3 commits on 1480b50).
- Nothing in this plan is pushed, merged to `main` or deployed. Each of those needs the owner's word (section 8).

**Abbreviations used in file lists.**

| Short | Path |
|---|---|
| `web/` | `apps/web/src/` |
| `(a)/` | `apps/web/src/app/(authenticated)/` |
| `db/` | `packages/db/` |
| `mig/` | `packages/db/src/migrations/` |
| `tb/`, `tg/` | `tests/behaviour/`, `tests/governance/` |
| `loc/*/x.json` | `apps/web/src/i18n/locales/{en,hi,bo}/x.json` (all three) |
| `loc/*.json` | the root bundles `apps/web/src/i18n/locales/{en,hi,bo}.json` (chrome, including `crumb.*`) |
| `spec/` | `specs/172-programme-foundation/` |

---

## 1. Conflicts between the areas, and how they are resolved

I checked each claim below against the code before deciding.

| # | Conflict or error | Resolution | Checked against |
|---|---|---|---|
| 1 | Three schema plans: area 1 wants `00NN` plus `0PP`; area 2 wants `0051`; area 3 wants `0051`, `0052`, `_post/023` and `_post/024`. Parallel drizzle generations would collide on `meta/_journal.json` and the snapshot chain | **One** numbered migration, `0051_programme_rules.sql`, holds all the DDL of every area, with one snapshot. Task **S0** in wave 1 owns it. The `_post` files get the numbers 023, 024 and 025 (section 2) | Migrations are drizzle-generated with a hand header (`0049_assignments.sql`). The journal ends at idx 50 |
| 2 | `catalog-expected.json` is compared **exactly**: `postApplied`, tables and columns (`catalog-check.ts:178-183`). Two tasks that each add a `_post` file in the same wave would conflict | At most one task per wave adds a `_post` file and owns `catalog-check.ts` and `catalog-expected.json`: S0 (W1), A (W2), J1 (W3) | `catalog-check.ts:53-56` |
| 3 | Locale files: `adminData.json` is touched by six features, `admin.json` by four and `programmes.json` by four. They cannot be owned per feature in parallel | Task **L0** (W1) lands **every new key** in en, hi and bo, plus every new audit-action row (section 3). Later tasks edit a locale file only to remove a key or change a value, and only when they are named as that file's owner for their wave. There is no unused-key test, so landing keys early is safe | `tb/i18n-bundles.test.ts` checks parity, ICU arguments and script only. `test_i18n_coverage` checks literals in the source only |
| 4 | `docs/audit-actions.md` is asserted both ways per action (`tb/_teaching-world.ts:136-150` `assertDocumented`; `rtt-attendance-marking.test.ts:289`) | L0 adds the rows for actions that are **new**, with the exact keys from section 3.2. A row for an action that is not yet written is harmless. An **existing** row changes together with the code that changes it, one owner per wave: D (W2, `rtt.attendance.marked` gains `changes`) and B (W3, `teacher.posting.transferred` and `.corrected` gain `keptSubjectIds`) | Same files |
| 5 | Area 3 I audits `admin.user.create` with a new key `via` | Dropped. The onboarding writes `admin.user.create` with its documented keys (`email`, `role`, `linkKind: null`). The row-level audit `ascend_onboarding.row` already says it came from onboarding | `docs/audit-actions.md:62` |
| 6 | Every page route must be in `Breadcrumbs.ROUTABLE`, and every static segment needs a `crumb.*` label in en, hi and bo. Three new pages are planned (RT-21 `material`, G `retention`, I `onboarding`) | L0 adds the three `crumb.*` keys. The task that creates each page adds its route and segment to `web/components/nav/Breadcrumbs.tsx`, one owner per wave: G (W3), I (W4), F1 (W5). **RT-21 therefore moves to W5** | `tb/breadcrumbs.test.ts:49-51`, `tb/ui-chrome-i18n.test.ts:56-66` |
| 7 | `web/lib/training/attendance.ts`: D (area 2) rewrites the upserts; H (area 3) swaps the designation join | D in W2, H in W3 | `attendance.ts:112,126` |
| 8 | Area 3 J tests completion "through the trainer sheet" | After D, trainers cannot mark. J1 and J3 test through the **admin** sheet, the `rtt-attendance` grid and CSV, the `enrolment-phases` grid and CSV, and the approvals decision | area 2 §1.2 |
| 9 | Area 1 C ends My programmes for an inactive profile (`myParticipant` filters on active). Area 3 H's self-edit refuses an inactive profile with `?error=inactive` | After C, an inactive profile gets `notFound()` from `myParticipant`, so the `inactive` branch can never run. It is dropped, along with the key `programmes.profile.designationForm.inactive` | area 1 C.2 |
| 10 | Area 3 H validates the designation as 2 to 120 characters in zod, but the database CHECK allows 1 to 120. A stored one-character label from the old list would then block unrelated grid edits | **1 to 120, trimmed**, in both zod and the CHECK. The form error says "Write up to 120 characters, or leave it empty." | area 3 §2.2 |
| 11 | Area 1 A's `BEFORE DELETE` trigger on teachers deletes an untouched auto enrolment. S0 adds `enrolment_completions` with `ON DELETE RESTRICT` to enrolments | `teachers_drop_system_enrolment` also needs `AND NOT EXISTS (SELECT 1 FROM enrolment_completions c WHERE c.enrolment_id = e.id)`. Then a completed RTT cycle keeps the enrolment, and the teacher delete is refused in words by the existing RESTRICT | area 3 §4.2 |
| 12 | Area 1 asks for one numbered migration for the `'auto'` source and drizzle `ENROLMENT_SOURCES`. If S0 widened the constant, a form choice would exist before its label and before any writer used it | S0 widens only the CHECK text (SQL and the drizzle `check(...)`). A (W2) adds `"auto"` to `ENROLMENT_SOURCES` | `schema/enrolments.ts:18,52` |
| 13 | Area 2 E needs `roleLiveToday` exported from `lib/training/access.ts`. D exports it in W2, but E1 also runs in W2 | C (W1) exports `roleLiveToday` while it rewrites `access.ts` for `grantState` | `access.ts:68-78` |
| 14 | Area 2 makes `decidableTypes` async in the engine task, which breaks compiling of `approvals/page.tsx`, `approvals/data.ts` and `chrome-counts.ts` until the pages task lands | E1 makes those three edits as compile-only `await` changes. E2 (W3) owns the pages' authorization: `requireDecider` and `openApproval` scope. E2 is therefore **Opus** | `approvals/data.ts:55`, `approvals/page.tsx:48`, `chrome-counts.ts:87` |
| 15 | Grid core files: area 1 adds `rowScope` and label `secret`; area 2 adds an actor-aware `validate` and `notices`; area 3 I calls `entityRowProblems`; area 3 J adds labels in `references.ts` | **RG1** (W2): actor, notices and the enrolment rules. **RG2** (W3): `rowScope` and label secrets. J2 (W4): labels for the new entities. I (W4) calls the new required `actorId` | `admin/access.ts:112`; callers `actions.ts:249,355`, `csv.ts:471`, `tb/admin-user-roles.test.ts` |
| 16 | `admin/entities/programme-enrolments.ts`: area 1 A9 (inactive teacher) and area 2 §4 (own status, fresh reason) both edit `enrolmentRules` | Both go in **RG1**. Their tests go in a new `tb/admin-enrolment-rules.test.ts`, because A owns `tb/admin-programme-enrolments.test.ts` in W2 for its fallout | area 1 A.2, area 2 §4.2 |
| 17 | `admin/db-errors.ts` and its sentences would be edited by area 2 T2-01, area 3 H and area 3 J | Task **DE** (W2) maps **every** 0051 constraint once (section 2.2). `completion_rule_items_{phase,assignment,session}_fk` fire both on a wrong-programme insert and on deleting a listed parent. Area 3 gave them two keys; they get **one** key, `dbError.completionItemLink`, because the mapping is by constraint name | `db-errors.ts` maps by name |
| 18 | Area 3's T3-02 adds `schema/completion.ts`, the purge and the `completionsLiveTwice` invariant; T3-01 adds `designationsNotCarriedOver` | S0 does all four: the tables are S0's, so the RESTRICT reference is S0's (the DB-4 precedent) | `purge_demo_data.ts:487-491` |
| 19 | Area 3 wires the nightly sweep in the J app task | J1 wires it (`apps/worker/src/index.ts`), with `db/src/scripts/completion.ts`. That keeps the worker file in one task | `apps/worker/src/index.ts:58,152-166` |
| 20 | The cohort page and the cohort CSV are where area 3 H wants the designation; both files belong to the J app task | J3 adds the designation to both | area 3 §2.2 |
| 21 | `training/page.tsx` is touched by D (view link), RT-21 (material link) and area 2 T2-09 (reviews link) | D in W2. **F1** (W5) adds both the material link and the reviews link | page is identical on both branches |
| 22 | BQ-20's `hasLiveGrant` (16d0d4b) needs an open ASCEND enrolment **and** an active profile | Confirmed in `wt-bq20` `lib/training/access.ts:110-124`. Area 1's correction stands: the grant is an **active profile, in any enrolment status**. Otherwise a participant who has completed ASCEND would be locked out (journey 4, E2E `03-ascend.spec.ts:465-485`) | `wt-bq20` |
| 23 | Area 2's Training-item badge must exist on both branches | Confirmed. The nav item id `training` exists on both branches (`config/nav.ts` 415 on feat, 607 on integration), and integration's `chrome-counts.ts` is the same file | both worktrees |
| 24 | Area 3 L claims that the Home panel misses general consents | Confirmed. `panel.ts` on integration counts `consent_documents WHERE status='received' AND programme_id = $p` | integration `lib/programmes/panel.ts:66-70` |
| 25 | Governance test numbers: area 2 took 186, area 3 took 187 to 189, area 1 left two as `1xx`. The current maximum is 185 | 186 effective role (C), 187 draft plans (M, extended by RG2), 188 attendance admin-only (D), 189 consent deletion gated (G), 190 onboarding without passwords (I), 191 completion rules (J1, extended by J3) | `ls tests/governance` |
| 26 | The seed: area 1, area 2 and area 3 each edit `seed_demo.ts` | A fixes only what it breaks (the manual RTT `enrol` loop at `seed_demo.ts:180-181` would hit the unique index once auto-enrolment exists). **SD** (W5) adds all the new demo data. The E2E task on integration verifies it | integration `seed_demo.ts:180-181` |

---

## 2. Migrations

### 2.1 Files, owners and order

| File | Owner (wave) | Contents | Self-check |
|---|---|---|---|
| `mig/0051_programme_rules.sql` + `mig/meta/0051_snapshot.json` + `mig/meta/_journal.json` | **S0** (W1) | (a) `programme_enrolments_source_check` widened to `('manual','import','backfill','auto')` (area 1 A.2). (b) `programme_staff.reviews_submissions boolean NOT NULL DEFAULT false` + `programme_staff_reviews_check` (area 2 §2.2). (c) `ascend_participants.designation varchar(120)` + `ascend_participants_designation_check` (1 to 120, trimmed; area 3 §2.2). (d) `consent_documents.original_deleted_at timestamptz`, `original_deleted_by_user_id uuid` FK users `ON DELETE SET NULL` (area 3 §1.2). (e) `completion_rules`, `completion_rule_items`, `enrolment_completions`, with their indexes, CHECKs and composite FKs, exactly as area 3 §4.2 | One DO block: no `programme_staff` row reviews; the three tables and `enrolment_completions_live_uq` exist |
| `mig/_post/023_designation_text.sql` | **S0** (W1) | Area 3 §2.2 backfill: `designation = btrim(left(btrim(d.label), 120))` where null | Area 3's DO block, which raises when a listed designation is left without text |
| `mig/_post/024_rtt_enrolment.sql` | **A** (W2) | Area 1 A.2 `_post` with the delta of section 1 #11 | Area 1's two invariants |
| `mig/_post/025_completion_rules.sql` | **J1** (W3) | Area 3 §4.3: `completion_rule_status`, `apply_programme_completion`, `completion_recheck`, `programme_enrolment_reopen_revokes`, `completion_rule_activated`, `programme_completion_sweep`, 6 triggers; `REVOKE EXECUTE … FROM PUBLIC` on each | 6 triggers exist; the status function returns nothing for an empty array |

Rules that hold for all four files:
- Expand-only, N-1 compatible: varchar or boolean plus CHECK, no new pgEnum, `SET LOCAL lock_timeout = '5s'`.
- New tables get RLS on and API grants revoked from `_post/always/001` and `002` automatically.
- Before `_post/024` and `_post/025`, nothing else is ledgered on a fresh database. On upgrade, the numbered files run first, then `_post` in filename order. Neither 024 nor 025 depends on the other's objects: the completion triggers fire on `UPDATE` of enrolments, and the backfill only `INSERT`s, plus `UPDATE … SET status='withdrawn'`, which the completion trigger's `WHEN NEW.status='active'` ignores.
- Every schema wave (W1, W2, W3) ends with `scripts/upgrade-check.sh origin/main` PASS, fresh migrate twice (the second run applies nothing), and the catalog check: manifest match, invariants 0.

### 2.2 Constraint → sentence mapping (task DE, W2; keys from L0)

| Constraint | Key |
|---|---|
| `programme_staff_reviews_check` | `dbError.staffReviewsRole` |
| `ascend_participants_designation_check` | `dbError.participantDesignation` |
| `completion_rules_rtt_cycle_check` | `dbError.completionRttCycle` |
| `completion_rules_programme_label_uq` | `dbError.completionRuleLabel` |
| `completion_rules_pct_check` | `dbError.completionRulePct` |
| `completion_rules_cohort_fk` | `dbError.sessionCohort` (existing) |
| `completion_rule_items_one_kind` | `dbError.completionItemOneKind` |
| `completion_rule_items_{phase,assignment,session}_uq` | `dbError.completionItemTwice` |
| `completion_rule_items_{phase,assignment,session}_fk` | `dbError.completionItemLink`: "A requirement must be a phase, task or session of the rule's programme, and one listed in a completion rule cannot be deleted. Remove it from the rule first." |
| `enrolment_completions_enrolment_fk` | `dbError.enrolmentHasCompletion` |

`programme_enrolments_source_check` keeps its existing mapping, if it has one. `enrolment_completions_*_check` and `_rule_fk` are written only by code and SQL, never by a grid, so they get no sentence.

---

## 3. Shared files: who owns them in each wave

| File | W1 | W2 | W3 | W4 | W5 |
|---|---|---|---|---|---|
| `db/scripts/catalog-check.ts` | S0 | A | — | — | — |
| `db/scripts/catalog-expected.json` | S0 | A | J1 | — | — |
| `db/src/schema/enrolments.ts` | S0 (CHECK) | A (`ENROLMENT_SOURCES`) | — | — | — |
| `docs/audit-actions.md` | L0 (new rows) | D | B | — | — |
| `loc/*/training.json` | L0 | D (remove `takeAttendance`) | — | — | — |
| `loc/*/adminData.json` | L0 | — | H (remove the designations keys) | — | — |
| `loc/*/programmes.json` | L0 | — | E2 (`review.yes` value) | — | — |
| `loc/*/admin.json` | L0 | — | — | J3 (`cohort.error.reason_required` value) | — |
| `loc/*/teaching.json` | M | — | — | — | — |
| `loc/*/{rtt,approvals,repo}.json`, `loc/*.json` | L0 | — | — | — | — |
| `web/components/nav/Breadcrumbs.tsx` | — | — | G | I | F1 |
| `web/lib/training/access.ts` | C | D | — | — | — |
| `web/lib/guards.tsx` | C | D | — | — | — |
| `web/lib/documents.ts` | — | E1 | G | — | — |
| `web/admin/types.ts`, `(a)/admin/data/[entity]/actions.ts`, `csv.ts` | — | RG1 | RG2 | — | — |
| `web/admin/registry.ts` | — | — | H | J2 | — |
| `web/admin/references.ts` | — | — | RG2 | J2 | — |
| `web/admin/entities/ascend-participants.ts` | — | — | H | I | — |
| `(a)/admin/programmes/participants/[id]/page.tsx` | — | — | H | I | J4 |
| `web/lib/programmes/participant.ts` | C | — | H | — | — |
| `(a)/approvals/data.ts`, `approvals/page.tsx` | — | E1 | E2 | — | — |
| `(a)/training/page.tsx` | — | D | — | — | F1 |
| `docs/operations.md` | — | — | G | I | — |
| `db/src/scripts/seed_demo.ts` | — | A | — | — | SD |
| `tb/programmes-participant.test.ts` | C (only if it breaks) | — | H | — | J4 |
| `tb/training-access.test.ts`, `tb/training-workspace.test.ts` | — | D | — | — | F1 |
| `tb/admin-programme-enrolments.test.ts` | — | A | — | J3 | — |
| `tb/teacher-participation.test.ts` | — | A | — | — | J4 |
| `tg/test_184_duties_decide_access.test.mjs` | — | E1 | E2 | — | — |
| `tg/test_187_draft_plans.test.mjs` | M | — | RG2 | — | — |
| `tg/test_191_completion_rules.test.mjs` | — | — | J1 | J3 | — |

**Escape hatch.** A task that finds a key or an audit row missing from L0's catalogue adds it in a **separate commit that touches only that locale or doc file**, and names the commit in its review notes. The lead merges that commit first at the wave merge. This should be rare; L0's acceptance is that the catalogue is complete.

### 3.1 Key catalogue for L0

L0 adds keys only. It changes no existing text.
- English is final.
- hi is a Devanagari draft and bo a Tibetan draft. Both are machine drafts and nobody claims them as reviewed (AP-K).
- ICU arguments match en in all three languages.
- The English text is the area design's, at the place named, except where noted.
- Paths are relative to the namespace file. Put each key beside its existing siblings, which exist: `admin.teacherPostings`, `admin.consent`, `admin.cohort`, `admin.ascendParticipant`, `rtt.hub`, `rtt.marking`, `programmes.consent`, `programmes.profile`, `programmes.review`.

| File | Keys (arguments) | Text from |
|---|---|---|
| `adminData.json` | `entities.programme-enrolments.choices.source.auto`; `validation.enrolmentTeacherInactive` | area 1 A.2 |
| | `entities.programme-staff.columns.reviewsSubmissions`, `.help.reviewsSubmissions`; `validation.staffReviewsRole`; `dbError.staffReviewsRole` | area 2 §2.2 |
| | `validation.enrolmentOwnStatus`; `validation.enrolmentOutcomeReason` | area 2 §4.2 |
| | `notice.certificationEligibility` (`{teacher}`) | area 2 §3.2 |
| | `entities.ascend-participants.columns.designation`, `.help.designation` (and `fields.designation` if the entity's labels use `fields`); `dbError.participantDesignation` | area 3 §7 |
| | `entities.completion-rules.*`; `entities.completion-rule-items.*`; `validation.completionRuleNoItems`, `completionRuleSessionsNeedAttendance`, `completionRuleOverlap` (`{rule}`), `completionRuleLocked`, `completionItemRuleActive`, `completionItemOneKind`, `completionItemCohort`, `completionItemRttPhase`; `dbError.completionRttCycle`, `completionRuleLabel`, `completionRulePct`, `completionItemOneKind`, `completionItemTwice`, `completionItemLink` (section 2.2), `enrolmentHasCompletion` | area 3 §7, with `completionItemProgramme` and `inCompletionRule` replaced by `completionItemLink` |
| `admin.json` | `teacherPostings.kept.title`, `.intro`, `.item` (`{subject}`, `{date}`, both strings) | area 1 B.2 |
| | `consent.retention.*`; `consent.originalDeleted` (`{date}`); `onboarding.*`; `ascendParticipant.login.neverSignedIn`, `.setPassword`; `programmes.onboardLink` (beside the overview page's keys); `cohort.rule.*`; `cohort.completion.*`; `cohort.recheck`; `cohort.done.revoked`, `.rechecked`; `cohort.error.revoke_reason_required`, `.not_live`, `.other_open`, `.rule_not_applicable` | area 3 §7, **except** the value change of `cohort.error.reason_required`, which is J3's |
| `training.json` | `viewAttendance`; `materialLink`; `material.metaTitle`, `.back`, `.intro`, `.modules`, `.readings`, `.empty`, `.externalLink`; `reviewsLink` (`{count, plural, =0 … one … other …}`) | area 2 §1.2, §3.2, §2.2 |
| `rtt.json` | `marking.readOnly`; `hub.keptSubject` | area 2 §1.2; area 1 B.2 |
| `programmes.json` | `completion.heading`, `.attendance`, `.pending` (plural), `.phases`, `.tasks`, `.outstanding`, `.met`, `.completedOn` (`{date}`), `.cycle` (`{rule}`, `{date}`); `consent.originalDeleted` (`{date}`); `profile.designationForm.label`, `.save`, `.saved`, `.invalid` ("Write up to 120 characters, or leave it empty.") | area 3 §7, without `inactive` (section 1 #9). **Not** the value change of `review.yes`, which is E2's |
| `approvals.json` | `detail.attempt` | area 2 §2.2 |
| `repo.json` | `teacher.cycleCompleted` (`{rule}`, `{date}`) | area 3 §7 |
| `loc/*.json` (root) | `crumb.material`, `crumb.retention`, `crumb.onboarding` | "Session material", "Retention", "Onboard participants" |
| `teaching.json` (task **M**, not L0) | `sessions.lessonPrivate`; `approval.hint.draftShared` | area 1 M.2 |

### 3.2 New audit-action rows for L0

L0 adds these rows to `docs/audit-actions.md`, each in the section of its family. The metadata keys are exact.

| Action | `entity_type` | Metadata keys | Writer |
|---|---|---|---|
| `consent.original_deleted` | `consent_document` | `participantId`, `programmeId`, `status`, `participationEndedOn`, `deleteAfter`, `policyDays`, `objectKey` | G |
| `consent.retention_run` | `consent_document` (no `entity_id`) | `requested`, `deleted`, `skipped` | G |
| `ascend_participant.designation_changed` | `ascend_participant` | `by` (always `"self"`) | H |
| `ascend_onboarding.row` | `ascend_participant` | `line`, `cohortId`, `profile`, `login`, `enrolment` | I |
| `ascend_onboarding.bulk_import` | `cohort` | `rows`, `created_login`, `created_profile`, `linked`, `enrolled`, `unchanged`, `error` | I |
| `programme_enrolment.completed_automatically` | `programme_enrolment` (no `user_id`) | `ruleId`, `closedEnrolment`, `evidence` | J1 (SQL) |
| `programme_enrolment.completion_lapsed` | `programme_enrolment` (no `user_id`) | `ruleId`, `figures` | J1 (SQL) |
| `programme_enrolment.completion_restored` | `programme_enrolment` (no `user_id`) | `ruleId`, `figures` | J1 (SQL) |
| `programme_enrolment.completion_revoked` | `programme_enrolment` | `completionId`, `ruleId`, `reopened` | J1 (the reopen trigger; `user_id` = `NEW.status_changed_by_user_id`), J3 (`revokeCompletion`) |
| `programme_enrolment.cycle_completion_recorded` | `programme_enrolment` | `ruleId`, `completionId`, `hasReason` | J3 |

---

## 4. Waves and tasks

### 4.1 Wave protocol

1. **Branching.** The lead cuts `task/<id>` from the head of `feat/programme-foundation` after the previous wave has merged, in a worktree `D:/GML/wt-<id>`.
2. **Ownership.** A task touches only the files it owns, plus any file its full test run shows it broke, provided no other task in its wave owns that file. It names those files in its review notes.
3. **Before review.** The implementer runs typecheck, lint, governance, the task's own behaviour files and the named neighbouring suites. Schema tasks also run fresh migrate twice, the catalog check and `upgrade-check.sh origin/main`.
4. **Review.** An Opus reviewer reviews every task. Its findings are applied before the merge.
5. **Wave merge.** The lead merges the wave's tasks into feat in table order (`--no-ff`), then runs the **wave gate**: migrate twice, catalog, typecheck, lint, build, governance, scripts, the full behaviour suite, and the upgrade check in W1-W3. A red gate is fixed before the next wave branches.
6. **Integration.** After each feat wave, port step P*n* merges feat into integration (section 5). It runs in parallel with the next feat wave, because it works on another branch.
7. **One demo stack.** The `gml-demo` stack uses fixed ports. Only one worktree at a time may run `scripts/demo/up.sh` or E2E.

### 4.2 Timeline

| Step | feat | integration | Critical path |
|---|---|---|---|
| W1 | S0, L0, C, M | — | S0 |
| W2 | A, D, E1, RG1, DE | P1 (merge W1) | A |
| W3 | J1, RG2, B, H, G, E2, F2 | P2 (merge W2) | J1 |
| W4 | J2, J3, I | P3 (merge W3) | J3 |
| W5 | F1, J4, SD | P4 (merge W4) | J4 |
| W6 | — | P5 (merge W5, plus L) | P5 |
| W7 | — | E2E | E2E |
| W8 | DOC-F | DOC-I | DOC |
| W9 | — | P6 (merge DOC-F), then V (final verification) | V |

The critical path is S0 → A → J1 → J3 → J4 → P5 → E2E → DOC → V, about 14 to 18 working days.

### 4.3 Wave 1 (foundation)

| Task | Model | Owns | Builds | Must also update | Acceptance |
|---|---|---|---|---|---|
| **S0** Schema for all approvals | **Opus**, ~1.5 d | `mig/0051_programme_rules.sql`, `mig/meta/0051_snapshot.json`, `mig/meta/_journal.json`, `mig/_post/023_designation_text.sql`; `db/src/schema/enrolments.ts` (CHECK text only), `training.ts`, `ascend.ts`, `completion.ts` (new, with `COMPLETION_METHODS`), `index.ts`; `db/scripts/catalog-check.ts` (invariants `designationsNotCarriedOver`, `completionsLiveTwice`), `catalog-expected.json`; `db/src/scripts/purge_demo_data.ts`; `tb/programme-rules-schema.test.ts` (new) | Section 2.1 rows 0051 and 023. Generate the drizzle diff, then add the header, lock timeout and DO block by hand. The purge deletes `enrolment_completions` under the demo teachers' enrolments before the enrolments, and counts them in the dry run | `tb/catalog-check.test.ts`; `tb/seed-after-purge.test.ts` (only if the purge output changes); `tb/ascend-schema.test.ts` (only if it pins the column set) | Migrate twice; upgrade check PASS; catalog match with invariants 0; `test_182`; the new test refuses every new CHECK in raw SQL in a rolled-back transaction, shows `_post/023` idempotent and its self-check raising on a blank label, and shows the purge succeeding with a completion row; `admin-entities` green |
| **L0** Locale and audit catalogue | Sonnet, ~1.5 d | `loc/*.json`; `loc/*/{admin,adminData,training,rtt,programmes,approvals,repo}.json`; `docs/audit-actions.md` | Sections 3.1 and 3.2 | — | `i18n-bundles`, every `i18n-*` suite, `test_i18n_coverage`, `test_125`, typecheck; `git diff` shows only added keys and rows |
| **C** One login, many responsibilities (BQ-20) | **Opus**, ~2 d | `web/auth.ts`, `web/proxy.ts`, `web/lib/training/access.ts`, `web/lib/visibility.ts`, `web/lib/rtt/scope.ts`, `web/lib/rtt/progress.ts`, `web/lib/assignments.ts`, `(a)/dashboard/page.tsx`, `(a)/forms/page.tsx`, `web/app/api/webhooks/whatsapp/route.ts`, `web/lib/guards.tsx`, `web/lib/programmes/participant.ts`, `spec/decisions.md` (the BQ-20 WhatsApp line only); `tb/role-deactivation-live-grants.test.ts`, `tb/proxy-kept-login.test.ts`, `tb/ui-nav-inactive-record.test.ts` (the three new files from the branch), `tg/test_186_effective_role.test.mjs` (new) | Area 1 C.2 steps 1 and 2: rebase dcedc13, 48aabdb and 16d0d4b unchanged; then `grantState` and `roleNotOver`, `effectiveRole` shared by `auth()`, sign-in and `resolveSender`, `actorIsParticipant` and `myParticipant` filtered on active profiles. **Also export `roleLiveToday`** (section 1 #13) | `tb/assignments.test.ts`, `tb/proxy-role-matrix.test.ts`, `tb/_server-actions.ts`, `tg/test_127_dashboard_stats_real_counts.test.mjs` (from the branch); `tb/whatsapp-sender.test.ts` (area 1 C.4); `tb/programmes-participant.test.ts` if a case relied on an inactive profile. If `dashboard.viewed`'s documented keys must gain `recordInactive`, the lead adds it to `docs/audit-actions.md` at the merge | Area 1 C.4 green; `member-role`, `role-deactivation`, `auth-*`, `proxy-*`, `api-role-matrix`, `programmes-participant` and `whatsapp-*` green |
| **M** Draft lesson plans private (pages) | **Opus**, ~1 d | `db/src/schema/outlines.ts` (`sharedOutline`), `web/lib/teaching/visibility.ts`, `(a)/teaching/plans/[id]/page.tsx`, `(a)/teaching/sessions/[id]/page.tsx`, `(a)/repo/session/[id]/page.tsx`, `(a)/teaching/_components/ui.tsx`, `loc/*/teaching.json`; `tb/teaching-draft-privacy.test.ts` (new), `tg/test_187_draft_plans.test.mjs` (new: the pages allow-list rule) | Area 1 M.2, **without** the admin grid part (that is RG2) | — (`_repo-privacy-world.ts` must not gain the draft; area 1 M.4) | Area 1 M.4 page cases; `repo-privacy-*`, `teaching-plans`, `teaching-sessions` green |

### 4.4 Wave 2

| Task | Model | Owns | Builds | Must also update | Acceptance |
|---|---|---|---|---|---|
| **A** RTT auto-enrolment and backfill | **Opus**, ~2 d | `mig/_post/024_rtt_enrolment.sql`; `db/scripts/catalog-check.ts` (`rttBackfillPreview` and the two RTT invariants), `db/scripts/rtt-evidence-sql.ts` (new), `catalog-expected.json`; `db/src/schema/enrolments.ts` (`ENROLMENT_SOURCES` += `"auto"`); `web/lib/programmes/rtt-enrolment.ts` (new: the two reason constants); `db/src/scripts/seed_demo.ts` (replace the manual RTT `enrol` loop with `UPDATE programme_enrolments SET enrolled_on = day(-200) WHERE cohort_id = RTT_ALL AND teacher_id = ANY(…)`); `tb/rtt-enrolment-backfill.test.ts` (new) | Area 1 A.2 and A.4 items 1-7, with the delete guard of section 1 #11 | `tb/_admin-fixture.ts` (teacher rows also defer `DELETE FROM programme_enrolments WHERE teacher_id=$1`), `tb/_rtt-world.ts`, `tb/admin-programme-enrolments.test.ts` (:516, 588, 671 and every grid RTT enrolment of an active teacher: use the auto row), `tb/teacher-participation.test.ts`, `tb/training-delivery-rules.test.ts`, `tb/programme-reports.test.ts`, `tb/seed-after-purge.test.ts`, `tb/catalog-check.test.ts`, and any other file the full run flags that no other W2 task owns. A test that counts RTT-ALL globally is made race-safe (before ≤ figure ≤ after, or a district filter) | Area 1 A.4 items 1-7; upgrade check PASS (the N-1 baseline tests delete teachers); the catalog's RTT invariants are 0; full behaviour suite green **three runs in a row**; `scripts/demo/up.sh --reset --no-app` seeds cleanly |
| **D** Attendance by administrators only | **Opus**, ~1.5 d | `web/lib/training/access.ts`, `web/lib/guards.tsx`, `(a)/attendance/[rttSessionId]/actions.ts`, `(a)/attendance/[rttSessionId]/page.tsx`, `web/lib/rtt/attendance.ts`, `web/lib/training/attendance.ts`, `web/admin/entities/rtt-attendance.ts`, `(a)/training/page.tsx`, `loc/*/training.json` (remove `takeAttendance`), `docs/audit-actions.md` (`rtt.attendance.marked`: who it is, and `changes`); `tg/test_188_attendance_admin_only.test.mjs` (new) | Area 2 §1.2, feat parts | `tb/rtt-attendance-marking.test.ts`, `tb/cohort-attendance.test.ts`, `tb/training-access.test.ts`, `tb/training-workspace.test.ts` (area 2 §1.4) | Area 2 §1.4; `grep -r "attendance.mark" apps/web/src` finds nothing; a mark and its audit row commit together |
| **E1** Trainer review engine | **Opus**, ~2 d | `web/lib/programmes/review.ts` (new), `web/lib/approvals/types.ts`, `web/lib/approvals/index.ts`, `web/lib/approvals/handlers/assignment-submission.ts`, `web/lib/approvals/account-requests.ts` (`approvalHistory` labels), `web/lib/chrome-counts.ts`, `web/lib/documents.ts` (evidence branch), `(a)/approvals/data.ts` and `(a)/approvals/page.tsx` (compile-only `await decidableTypes(db, actor)`); `tb/_review-world.ts` (new), `tb/approvals-trainer-review.test.ts` (new), `tg/test_184_duties_decide_access.test.mjs` (`review.ts` reads no engagement or designation) | Area 2 §2.2: engine (`scopeFor`, `scopedDecisions`, async `decidableTypes`, the in-transaction re-check under `FOR SHARE`), `approverUserIds`, the badge as `reviews` on the Training item, evidence for in-scope reviewers. It uses C's exported `roleLiveToday` | `tb/approvals-badge.test.ts`, `tb/documents-api.test.ts` | Area 2 §2.4 cases 2-11 at the engine, badge and document level (the page cases are E2's); `approvals-core`, `approvals-queue`, `teach-back-approval` and `observation-signoff` green |
| **RG1** Grid: actor-aware rules, notices, enrolment rules | **Opus**, ~1 d | `web/admin/types.ts` (`validate(…, actor?)`, `notices?`), `web/admin/access.ts` (`entityRowProblems(…, actorId)`, required), `(a)/admin/data/[entity]/actions.ts`, `(a)/admin/data/[entity]/csv.ts`, `(a)/admin/data/[entity]/row-form.tsx` (renders notices), `web/admin/entities/programme-enrolments.ts`; `tb/admin-enrolment-rules.test.ts` (new) | Area 2 §4.2 (own status refused; an outcome move needs a fresh reason), area 2 §3.2's `notices` plumbing, area 1 A.2's rule (an open RTT enrolment of an inactive teacher is refused). The tests assume A's world: active teachers already hold an RTT-ALL row, so use inactive teachers or the auto row | `tb/admin-user-roles.test.ts` (signature) | Area 2 §4.4 and area 1 A.4 item 8, in en, hi and bo, through the real grid action and `importCsv`; every `admin-*` suite green |
| **DE** Database sentences, and the reviewer field | Sonnet, ~1 d | `web/admin/db-errors.ts` (section 2.2), `web/admin/entities/programme-staff.ts` (`reviewsSubmissions` field and validate); `tb/admin-db-errors-programme-rules.test.ts` (new: every constraint of section 2.2 raised in raw SQL maps to a sentence in en, hi and bo) | Area 2 T2-05 | `tb/admin-programme-staff.test.ts` | The flag saves on a trainer (grid and CSV), is refused on an assistant in words (validate and CHECK), and is audited in the transaction; every new constraint has its sentence |

### 4.5 Wave 3

| Task | Model | Owns | Builds | Must also update | Acceptance |
|---|---|---|---|---|---|
| **J1** Completion rules in SQL | **Opus**, ~2 d | `mig/_post/025_completion_rules.sql`; `db/src/scripts/completion.ts` (new, `sweepProgrammeCompletion`), `db/package.json` (export `./scripts/completion`), `catalog-expected.json`; `apps/worker/src/index.ts` (the sweep in the `deleteOldNotifications` arm); `tb/completion-rules-sql.test.ts` (new), `tb/worker-completion-sweep.test.ts` (new, via `_worker.ts`); `tg/test_191_completion_rules.test.mjs` (new: the worker calls the sweep; `_post/025` revokes EXECUTE and its constraint triggers are DEFERRABLE) | Area 3 §4.3 | — | Area 3 §4.6 SQL cases, including the deadlock, double commit, rollback, lapse, reopen, activation and failure-isolation cases, with marks written by an admin; migrate twice; upgrade check; catalog |
| **RG2** Grid row scope: drafts hidden | **Opus**, ~1.5 d | `web/admin/types.ts` (`rowScope`), `web/admin/access.ts` (if needed), `(a)/admin/data/[entity]/page.tsx`, `(a)/admin/data/[entity]/actions.ts`, `(a)/admin/data/[entity]/csv.ts`, `web/admin/references.ts` (`LabelSource.secret`), `web/admin/entities/course-outlines.ts`, `web/admin/entities/outline-lessons.ts`; `tb/admin-draft-plans-grid.test.ts` (new); `tg/test_187_draft_plans.test.mjs` (both entities declare `rowScope`) | Area 1 M.2, admin grid part | — | Area 1 M.4 grid cases; every `admin-*` and `admin-csv-*` suite green |
| **B** Learning kept after a transfer | **Opus**, ~1.5 d | `web/lib/rtt/scope.ts` (teacher branch), `(a)/admin/teachers/[id]/postings/actions.ts`, `(a)/admin/teachers/[id]/postings/page.tsx`, `(a)/rtt/page.tsx`, `docs/audit-actions.md` (`keptSubjectIds` on `teacher.posting.transferred` and `.corrected`); `tb/rtt-transfer-continuity.test.ts` (new) | Area 1 B.2 | `tb/admin-teacher-postings.test.ts` if it pins the transfer metadata | Area 1 B.4; `rtt-place`, `quiz-rtt-scope`, `scorm-*`, `teacher-transfer`, `teacher-postings` green |
| **H** Free-text designation | Sonnet (Opus review: the self-edit is an owner-resolved write), ~1 d | `web/admin/entities/ascend-participants.ts`, `web/admin/entities/designations.ts` (delete), `web/admin/registry.ts`, `web/lib/programmes/participant.ts`, `(a)/admin/programmes/participants/[id]/page.tsx`, `(a)/programmes/profile/page.tsx`, `(a)/programmes/profile/actions.ts` (new), `web/lib/training/attendance.ts` (the designation join), `loc/*/adminData.json` (remove `entities.designations.*`, `entities.ascend-participants.columns.designationId` and `.help.designationId`) | Area 3 §2.2 app, with the deltas of section 1 #9 and #10. The cohort page and the cohort CSV are J3's | `tb/admin-ascend-participants.test.ts`, `tb/admin-ascend-participant-detail.test.ts`, `tb/programmes-participant.test.ts`, `tb/staff-pii-projection.test.ts` (area 3 §2.4) | Area 3 §2.4; `admin-entities` green (the registry lost an entity); the self-edit is audited with `{by:"self"}` and no value |
| **G** Consent retention behind the legal gate | **Opus**, ~1.5 d | `web/lib/consent-retention.ts` (new), `(a)/admin/programmes/consent/retention/page.tsx` and `actions.ts` (new), `(a)/admin/programmes/consent/page.tsx`, `web/lib/documents.ts` (consent branch: 410 for a deleted original), `web/components/nav/Breadcrumbs.tsx` (the `retention` route and segment), `.env.example`, `docker-compose.yml`, `README-deploy.md`, `docs/operations.md`; `tb/consent-retention.test.ts` (new), `tg/test_189_consent_deletion_gated.test.mjs` (new) | Area 3 §1.2 | — (`breadcrumbs` and `ui-chrome-i18n` pass with the route added) | Area 3 §1.4; with the variable unset, no path deletes anything; a deleted original answers 410 and still counts as verified; `consent-review` and `documents-api` green |
| **E2** Approvals pages for reviewers | **Opus**, ~1.5 d | `(a)/approvals/data.ts` (`requireDecider`, `openApproval` scope, delete `DECIDER_ROLES`), `(a)/approvals/page.tsx`, `(a)/approvals/[id]/page.tsx`, `(a)/approvals/decision-form.tsx`, `web/components/programmes/SubmissionDetail.tsx` (new), `web/lib/programmes/submission.ts` (new), `(a)/admin/programmes/submissions/[id]/page.tsx`, `loc/*/programmes.json` (`review.yes` value) | Area 2 §2.2: the pages and the trainer-safe attempt view | `tb/approvals-queue.test.ts`, `tb/approvals-trainer-review.test.ts` (page case 1), `tb/programmes-assignments.test.ts` (wording), `tg/test_184…` (the approvals pages call no `requireRole(`) | A member reviewer opens `/approvals` and `/approvals/[id]`, sees the attempt inline and no `/admin` link; out of scope is a 404; a non-decider goes to `/forbidden`; the admin submission page renders unchanged |
| **F2** Certification eligibility warning | Sonnet, ~0.5 d | `web/admin/entities/certifications.ts` | Area 2 §3.2, the notice | `tb/admin-certifications.test.ts` | Area 2 §3.4 for certifications |

### 4.6 Wave 4

| Task | Model | Owns | Builds | Must also update | Acceptance |
|---|---|---|---|---|---|
| **J2** Completion configuration grid | Sonnet, ~1 d | `web/admin/entities/completion-rules.ts` (new), `web/admin/entities/completion-rule-items.ts` (new), `web/admin/registry.ts`, `web/admin/references.ts` (`LABELS.assignments`, `LABELS.completion_rules`, `COMPOSITE_LINKS`); `tb/admin-completion-rules.test.ts` (new) | Area 3 §4.4, the configuration grid, without `db-errors.ts` (DE did it) | — | Area 3 §4.6 grid cases |
| **J3** Completion in the app | **Opus**, ~2 d | `web/lib/programmes/completion.ts`, `(a)/admin/programmes/cohorts/[id]/actions.ts`, `(a)/admin/programmes/cohorts/[id]/page.tsx` (rule blocks, plus the designation after the name), `web/app/api/admin/programmes/cohorts/[id]/report/route.ts` (trailing columns, `designation` first), `loc/*/admin.json` (`cohort.error.reason_required` value); `tb/programme-auto-completion.test.ts` (new); `tg/test_191…` (`completion.ts` names no `certifications`; `reason_required` for a missing reason) | Area 3 §4.4, the app: `completionStatus`, `recordCompletion` (a reason for both outcomes, a completion row), `revokeCompletion`, `recheckCompletion`, the cohort actions and page | `tb/programme-completion.test.ts` (`:73` reason; the trailing CSV columns), `tb/admin-programme-enrolments.test.ts` (one case: deleting an enrolment with a completion is refused in words) | Area 3 §4.6 app cases through the admin write paths; the cohort page and its CSV agree |
| **I** Bulk onboarding of participants | **Opus**, ~2 d | `web/lib/accounts.ts` (new), `(a)/admin/users/actions.ts`, `web/lib/programmes/onboarding.ts` (new), `(a)/admin/programmes/onboarding/page.tsx`, `actions.ts`, `onboarding-form.tsx` (new), `(a)/admin/programmes/page.tsx`, `web/admin/entities/ascend-participants.ts` (export `normalisePhone`), `(a)/admin/programmes/participants/[id]/page.tsx` ("Has never signed in", link to Users), `web/components/nav/Breadcrumbs.tsx` (the `onboarding` route and segment), `docs/operations.md` (onboarding and handover runbook); `tb/ascend-onboarding.test.ts` (new), `tg/test_190_onboarding_no_passwords.test.mjs` (new) | Area 3 §3.3, with the audit delta of section 1 #5. `onboardParticipants` calls `entityRowProblems(…, actor.id)` | `tg/test_172_admin_user_management.test.mjs` (reads `lib/accounts.ts`) | Area 3 §3.5, including concurrency, failure rollback and the search for the generated secret; `admin-user-link`, `auth-initial-password`, `member-role` and `admin-users-*` green |

### 4.7 Wave 5

| Task | Model | Owns | Builds | Must also update | Acceptance |
|---|---|---|---|---|---|
| **F1** Session material, and the Training links | **Opus**, ~1 d | `(a)/training/material/[sessionId]/page.tsx` (new), `web/components/nav/Breadcrumbs.tsx` (the `material` route and segment), `(a)/training/page.tsx` (the material link, and the reviews link with `listApprovals(…, { itemType: "assignment_submission" })`); `tb/training-material.test.ts` (new) | Area 2 §3.2 RT-21, and area 2 T2-09 | `tb/training-workspace.test.ts`, `tb/training-access.test.ts` (natural expiry; the material capability) | Area 2 §3.4; a reviewer sees "N submissions wait for your review", and nobody else does |
| **J4** Completion displays, English consent, deleted-original note | Sonnet, ~1 d | `(a)/programmes/page.tsx` (the completion block; the consent section in English with `lang="en"`; "original deleted on"), `(a)/admin/programmes/participants/[id]/page.tsx` (each enrolment's completion line), `web/lib/programmes/participation.ts`, `(a)/repo/teacher/[id]/page.tsx` | Area 3 §4.4 displays, §5.2 (K) and §1.2 (the participant note) | `tb/programmes-participant.test.ts` (area 3 §5.3), `tb/teacher-participation.test.ts` (cycle completions) | The participant, cohort and CSV figures agree; the hi and bo pages show the consent block in English |
| **SD** Demo seed | Sonnet, ~1 d | `db/src/scripts/seed_demo.ts` | The demo data in section 4.8 | — | `up.sh --reset --no-app` seeds twice cleanly; a SQL spot check of every item in 4.8 |

### 4.8 Demo data that SD adds (synthetic only)

1. **dawa.** A `teacher` login whose `teachers` row is **inactive**. She has a live RTT `trainer` programme role with a trainer duty on one RTT webinar (C, kept login).
2. **nawang.** A `member` login whose only programme role is revoked (C, locked login).
3. **A draft plan for tsering:** "Fractions, Grade 4, Term 2", one lesson, `approval_status = 'draft'` (M).
4. **A Drass-zone RTT subject** with one held webinar. Fatima Bano (GMS Drass, no login) is marked present by progadmin (B).
5. **Reviewer flag.** stanzin's ASCEND trainer role has `reviews_submissions = true`. iqbal's and rinchen's roles stay false (E).
6. **Designation text.** `designation` is written as text ('ZEO', 'Headmaster', 'Principal'). The seed no longer inserts `designations` rows or `designation_id` (H).
7. **An inactive closing rule "ASCEND 0.1 completion"** (80%), with items Phase 1, Webinar 1, Webinar 2, the in-person day and the School improvement plan (J).
8. **Cohort "ASCEND 0.1 demo B".** One participant without a login, Sonam Dolkar. Two held sessions: one has her present mark and the other is unmarked. Her Phase 1 is completed. An inactive closing rule "Demo B completion" (80%) lists both sessions and Phase 1. This lets E2E show automatic completion live (J).
9. A's change stays: no manual RTT enrolments.

---

## 5. Integration branch (redesigned nav, dashboard and shells)

**Method.** After each feat wave merges, a port step merges feat into `integration/redesign-programmes` (one merge commit) and resolves the conflicts listed below. It then applies the integration-only follow-ups and runs the integration gate: typecheck, lint, build, governance (including `test_redesign_l10n_register` and `ui-redesign-nav`), and the full behaviour suite. E2E is gated only in W7, because the specs need the final seed. **Integration never merges back into feat.**

| Port | Model | Conflicts and integration-only work |
|---|---|---|
| **P1** (after W1) | Sonnet, Opus review | `web/lib/training/access.ts`: the import-line conflict; keep integration's `rtt` field next to C's `grantState`, `roleNotOver` and the `roleLiveToday` export. `(a)/dashboard/page.tsx`: BQ-20's `recordInactive` hunk; check `test_127`. Port `tb/ui-nav-inactive-record.test.ts` to integration's Sidebar, BottomTabs and /menu markup (hrefs, not classes). M's edits to `(a)/teaching/sessions/[id]/page.tsx` and `(a)/teaching/_components/ui.tsx` go into the integration markup (the `draftHint` prop). L0's keys go into integration's `loc/*.json`, `loc/*/admin.json` and `loc/*/repo.json`, M's into `loc/*/teaching.json`: key-level union, no text lost |
| **P2** (after W2) | **Opus** | `web/lib/training/access.ts`: D's capabilities, keeping `rtt`. `(a)/dashboard/programme-todos.ts`: delete `notMarked` and the markers block (it no longer compiles without `attendance.mark`). `loc/*/home.json`: remove `todos.markAttendance`. `tb/dashboard-programmes.test.ts`: remove the marking assertions, and make the RTT figure race-safe (A). `tb/dashboard-todos.test.ts`: likewise if it asserts marking rows. Integration variants of `tb/training-access.test.ts` and `tb/training-workspace.test.ts`: D's edits. `(a)/admin/data/[entity]/row-form.tsx`: RG1's notices in the integration markup. `(a)/approvals/page.tsx`: E1's `await` |
| **P3** (after W3) | **Opus** | `(a)/admin/data/[entity]/page.tsx`: RG2's three `rowScope` reads in the integration markup. `(a)/approvals/page.tsx`, `[id]/page.tsx` and `decision-form.tsx`: E2's logic (`requireDecider`, `decisionsFor(type, grant)`, hiding `recordHref`, the inline `SubmissionDetail`) in the integration markup. `(a)/rtt/page.tsx`: B's "Started at an earlier school" chip with integration's chip class |
| **P4** (after W4) | Sonnet | Expected clean: `loc/*/admin.json` gets J3's value change merged into integration's copy. Run the suites |
| **P5** (after W5) | Sonnet, ~1.5 d | Integration variants of `tb/training-workspace.test.ts` and `tb/training-access.test.ts`: F1's edits. **Plus L (integration only):** `web/lib/programmes/panel.ts`, `consentWaiting` scope (area 3 §6.2); `tb/dashboard-programmes.test.ts` gets a general received consent; new `tb/programme-figures-consistency.test.ts` (area 3 §6.3, all eight steps) |
| **E2E** (W7) | Sonnet, ~2 d | Section 9.3: `tests/e2e/support.ts`, `01-roles` to `06-phone-pages`, and `playwright.config.ts` if the project chain must change |
| **DOC-I** (W8) | Sonnet, ~1 d | `docs/product/GML-CURRENT-FEATURES-AND-USER-JOURNEYS.md`, regenerated `.docx` and `.pdf` (same method as 28fc604, 78ec948 and acf44b8): the roles table (trainers view attendance and review when assigned; assistants read it); features (free-text designation, automatic completion, onboarding, retention behind a gate); journeys 2 step 4, 3, 4 and 7 step 4 (the limitation is gone); the "Today versus the GML team's requests" table, which now shows built behaviour. `docs/i18n-review/existing-strings-backlog.md`: list this plan's new hi and bo keys as draft-unreviewed for Tashi |
| **P6** (W9) | lead | Merge DOC-F (Markdown only) into integration, then V |

**Unchanged on both branches by design:** `config/nav.ts`, `components/nav/{Sidebar,BottomTabs,…}`, `components/shells/*`, `layout.tsx` and `menu/page.tsx`. The reviewer's badge rides on the existing Training item, and a kept login reuses the member menu. No new nav label means no new row in the redesign l10n register.

---

## 6. Existing tests, fixtures, seed and docs to update: cross-index

| File | Task(s) |
|---|---|
| `tb/_admin-fixture.ts`, `tb/_rtt-world.ts` | A |
| `tb/_server-actions.ts`, `tb/assignments.test.ts`, `tb/proxy-role-matrix.test.ts`, `tb/whatsapp-sender.test.ts`, `tg/test_127_…` | C |
| `tb/programmes-participant.test.ts` | C (if needed), H, J4 |
| `tb/admin-programme-enrolments.test.ts` | A, J3 |
| `tb/teacher-participation.test.ts` | A, J4 |
| `tb/training-delivery-rules.test.ts`, `tb/programme-reports.test.ts`, `tb/seed-after-purge.test.ts` | A (S0 for the purge output, if it changes) |
| `tb/catalog-check.test.ts` | S0, A |
| `tb/ascend-schema.test.ts` | S0 (if it pins the columns) |
| `tb/rtt-attendance-marking.test.ts`, `tb/cohort-attendance.test.ts` | D |
| `tb/training-access.test.ts`, `tb/training-workspace.test.ts` | D, F1; integration variants P2, P5 |
| `tb/approvals-badge.test.ts`, `tb/documents-api.test.ts` | E1 |
| `tb/approvals-queue.test.ts`, `tb/programmes-assignments.test.ts` | E2 |
| `tg/test_184_duties_decide_access.test.mjs` | E1, E2 |
| `tb/admin-user-roles.test.ts` | RG1 |
| `tb/admin-programme-staff.test.ts` | DE |
| `tb/admin-certifications.test.ts` | F2 |
| `tb/admin-ascend-participants.test.ts`, `tb/admin-ascend-participant-detail.test.ts`, `tb/staff-pii-projection.test.ts` | H |
| `tb/admin-teacher-postings.test.ts` | B (if it pins the metadata) |
| `tg/test_172_admin_user_management.test.mjs` | I |
| `tb/programme-completion.test.ts` | J3 |
| `tb/breadcrumbs.test.ts`, `tb/ui-chrome-i18n.test.ts` | Not edited; G, I and F1 keep them green through `Breadcrumbs.tsx` |
| `tb/dashboard-programmes.test.ts`, `tb/dashboard-todos.test.ts` (integration only) | P2, P5 |
| `tb/ui-nav-inactive-record.test.ts` (integration port) | P1 |
| `tests/e2e/support.ts`, `01`-`06`, `playwright.config.ts` (integration) | E2E. feat's own `01`/`02` copies are not a gate, as before, and are left as they are |
| `db/src/scripts/seed_demo.ts` | A, SD |
| `db/src/scripts/purge_demo_data.ts` | S0 |
| `docs/audit-actions.md` | L0, D, B |
| `docs/operations.md` | G, I |
| `README-deploy.md`, `.env.example`, `docker-compose.yml` | G |
| `spec/decisions.md` | C (BQ-20 line), DOC-F |
| `spec/tasks.md`, `release-readiness.md`, `release-runbook.md`, `readiness-report.md`, `test-evidence.md` | DOC-F |
| `docs/demo/RUNBOOK.md`, `DEMO-SCRIPT.md`, `FINAL-DEMO-READINESS-REPORT.md` (the same files on both branches) | DOC-F on feat, merged by P6 |
| `docs/product/*` and `docs/i18n-review/existing-strings-backlog.md` (integration) | DOC-I |

**DOC-F (W8, Sonnet, ~1 d) writes:**
- **`decisions.md`:** a section "Decisions taken while implementing AP-A..AP-M", which is section 7 of this plan, and the open questions at the end of section 7.
- **`tasks.md`:**
  - existing rows: F2-05, F2-07, RT-08, RT-17, RT-21, AS-13, DF-01, AR-01, AS-01/AS-04 (designations), AS-05 (retention), AR-06, QR-03 (the RTT invariant is now built) and the BQ-20 row;
  - one row per task of this plan, each with its commits and tests.
- **`release-readiness.md`:**
  - the migrations table rows for 0051 and `_post/023`, `024` and `025`, with their data effects;
  - the behaviour changes operators must know: auto-enrolment, the kept and locked logins, trainers no longer marking, reviewers needing the flag, the completion reason, automatic completion being off until a rule is turned on, free-text designation, the retention gate, onboarding activation, draft privacy and kept learning after a transfer;
  - the SEC-7 sentence, because the grid now refuses changing one's own status;
  - the rollback floors (section 10);
  - "hi and bo are drafts, not reviewed; consent wording is shown in English only".
- **`release-runbook.md`:**
  - IT runs the catalog preview `rttBackfillPreview` on production first;
  - the CSV freeze;
  - the manual, audited undo SQL for the RTT backfill;
  - "do not set `CONSENT_ORIGINAL_DELETION`";
  - re-run `_post/023`'s UPDATE after an N-1 window;
  - the steps of the rehearsal on a restored dump.
- **`readiness-report.md`, `test-evidence.md`:** the final evidence from V.
- **Demo docs:** RUNBOOK and DEMO-SCRIPT follow the E2E steps; progadmin marks attendance, stanzin views it and reviews. The FINAL-DEMO-READINESS-REPORT gets the new date, commits and verdicts.

---

## 7. Decisions for `decisions.md` (where the requirements left room)

The defaults are conservative. Each one can be reversed in a small change.

**7.1 A: RTT enrolment**
1. Eligible means every **active** `teachers` row. Every enrolment goes to RTT-ALL (there are no intake cohorts).
2. "Real evidence" of taking part means:
   - present or late RTT marks;
   - her own RTT learning records: lesson and reading ticks, attempts or submissions of quizzes on an RTT subject, SCORM attempts;
   - classroom records: cycles, classroom sessions, plans, assessments;
   - her own teach-back, observation-cycle or classroom-session videos.

   These do not count: absent-only or excused-only marks, pairings, class links, and phase fields typed by admins.
3. The backfill skips anyone who has any RTT enrolment, in any status or cohort. It never changes a `teachers` row.
4. Deactivating a teacher sets her open RTT enrolment to `withdrawn`, with the reason "Teacher record deactivated". Reactivating her reopens only an enrolment the system closed. One an admin closed stays closed.
5. A new source value, `auto`, marks the rows the trigger makes. Deleting a teacher deletes only an enrolment the system made, with no records under it (marks, attempts, phases, pairings, completions).
6. `enrolled_on` is the teacher's `created_at` (IST). A withdrawn row's `ended_on` is her last `updated_at`. Both are stated assumptions.
7. There is no audit row per trigger. The enrolment carries the reason, the actor and the time, and the backfill prints its counts in the migrate log.
8. The backfill runs inside the release migration (`_post/024`). Migrating production therefore runs it, and needs the owner's explicit approval after IT's preview (section 8).

**7.2 B: transfers**
1. The rule is derived, with no carry-over table. A subject stays open when she has her own activity on it, or a present or late mark.
2. The unit is the subject. There is no expiry. A school correction also keeps started work.
3. Staff reports keep attributing her to her current school.
4. The exception is audited three ways: the postings page card, `keptSubjectIds` in the transfer and correction audit rows, and the evidence rows themselves.

**7.3 C: one login, many responsibilities**
1. A kept login acts as `member`.
2. The ASCEND grant is an **active participant profile**, in any enrolment status.
3. A `member` is locked only when every responsibility she held has ended. A new login, or one whose only role starts in the future, stays open.
4. The lock is computed on each request and never written to `users`.
5. A locked login is not a WhatsApp sender. My programmes needs an active profile.
6. There is no "locked" chip in the admin pages.

**7.4 D: attendance**
1. Trainer and assistant duties get `attendance.view`. The assistant sees the assistant projection, without consent status. Observers and support see no sheet. A volunteer gets exactly her duty's rights.
2. The save action is admin-only (`/forbidden` for everyone else). The read-only sheet hides the viewer's own row.
3. The audit records each changed row (from, to, minutes) inside the save's transaction.
4. No database trigger enforces who marks. Marks trainers made before the release stay as history.
5. Programme admins stay global (BQ-29 is still open).

**7.5 E: assignment reviews**
1. A trainer or indigenous trainer reviews only when an administrator ticks "Reviews submissions" on her role (default off). This keeps a programme-wide RTT trainer from silently gaining every teacher's work.
2. Trainers approve or request changes. Rejecting stays an administrator's decision.
3. The scope is the enrolment's programme, and the role's cohort when the role names one. Session duties do not grant review.
4. Reviewers see names only, never e-mail, phone, school or consent.
5. The badge sits on the Training item, with a link on /training. There is no new nav item.

**7.6 F: trainers, volunteers, certification**
1. RT-21 is a separate read-only page for the `trainer` duty on RTT sessions. It narrows to the session's module when one is set, and viewing it is not audited.
2. The eligibility warning appears when a certification is saved in the grid (certifications have no CSV import). It warns unless the teacher is active, at a school recorded as government, in Ladakh (state `LA`). An unknown school type also warns. It never blocks.

**7.7 G: consent**
1. Received or verified forms stay locked for the participant (SEC-4). The authorised correction is an administrator's upload, which supersedes the old form and is audited with `supersedes`. Another administrator verifies it (SEC-7). This is unchanged.
2. Retention keeps the consent row, its status and its verification fields, the profile and the enrolments. It deletes the stored file, its original filename and the review note.
3. The gate is the environment variable `CONSENT_ORIGINAL_DELETION=enabled`, set by IT only after written approval. It is not an admin setting.
4. There is no schedule. Deletion is a manual super-admin batch of at most 100 forms, taken from the dry run's ids and re-checked under lock.
5. A form whose participant was never enrolled is never due; a person decides.
6. Minimising the rest of the profile after the 90 days is not built. It is a legal question (section 8).

**7.8 H: designation**
1. Free text, 1 to 120 characters, trimmed, stored as written. The designations grid is removed. The table and `designation_id` stay until a later contract release.
2. A participant edits only her own designation, which is audited without values.

**7.9 I: bulk onboarding**
1. Tracking programmes only, one cohort per upload, at most 200 rows.
2. Matching is by e-mail, else by folded name and phone. A name alone never matches.
3. Onboarding never overwrites a profile, changes an existing login's role or reactivates anyone.
4. Each row needs an e-mail or a phone. A row without e-mail gets a profile and an enrolment, and no login.
5. A new login gets the system role `member` only. Programme roles stay in the Programme staff grid and its CSV.
6. Activation is the existing per-person "Set password" at handover, followed by a forced change at first sign-in. One-time recovery links (`generateLink`) are rejected, because link previews consume them.

**7.10 J: completion**
1. Rules list explicit items: phases, tasks and sessions. Rules start inactive, the attendance default is 80%, and no migration seeds a rule. GML configures the ASCEND rule; the demo seed's rules are demo data.
2. Closing rules complete the enrolment. Cycle rules record a completion beside an open enrolment. RTT rules never close (CHECK), and RTT phase items are refused.
3. Attendance:
   - present or late, over the listed sessions that are not cancelled and apply to her cohort;
   - every listed session must have been held;
   - excused counts as not attended;
   - there is no exemption for late joiners;
   - integer arithmetic: 80% of 7 sessions needs 6.
4. Only `active` enrolments complete automatically. An administrator's own enrolment never does.
5. Completion is once per rule. A revoked automatic completion is never recorded again automatically.
6. A correction after completion sets a "lapsed" warning and writes an audit row, and never undoes the completion. An admin then revokes it (which reopens the enrolment, with a reason) or keeps it.
7. The admin override needs a reason for both outcomes, and `completed` writes a completion row. In the grid, nobody changes her own enrolment's status, and a move into or out of an outcome needs a newly typed reason.
8. The completion date is the date it is recorded (IST). Completion never writes `certifications`.

**7.11 K:** only the participant-facing consent wording is forced to English (`lang="en"`). Admin pages stay localised. Nothing claims the hi or bo text is reviewed.

**7.12 L:** places are attributed to the current place, as built. The panel counts general consents. All completion figures come from one SQL function.

**7.13 M:**
1. A draft is a plan with `approval_status = 'draft'`, that is, never sent. Admins are excluded from it too.
2. Programme outlines are unchanged. Session drafts are out of scope; their copy is corrected instead.
3. A session that uses a lesson from a draft plan shows a sentence instead of the lesson.

**7.14 Process decisions (this plan):**
1. One numbered migration holds all the DDL.
2. Locale keys and audit rows land first.
3. feat is ported to integration after every wave.
4. The seed is edited on feat; E2E runs on integration.

**Open questions for the owner.** They do not block the build; the defaults above apply until they are answered.
1. What makes up an RTT cycle (which tasks, sessions, and possibly quizzes or lessons)?
2. Should an excused absence count as attended?
3. Should late joiners be exempt from required sessions held before they enrolled?
4. Should the rest of the profile be minimised after the 90 days?
5. Is an old verified consent still valid on re-enrolment after its original was deleted?
6. Should programme admins be scoped to their programmes (BQ-29)?

---

## 8. What needs an external approval, and what is built instead

| Requirement | Needs | Built instead (and tested) |
|---|---|---|
| **G: irreversible deletion of consent originals** | GML's formal retention policy plus a privacy and legal review (DPDP Act 2023). Then IT sets `CONSENT_ORIGINAL_DELETION=enabled`, naming that approval in the change request | Retention metadata, the expiry calculation, a dry-run report page, a safe deletion mechanism (super admin only, confirmation, re-checked under lock, at most 100), per-row audit, the 410 response, the runbook (including the DR mirror step) and tests. **Off by default, with no schedule.** A governance rule keeps the worker and scripts away from it. Profile minimisation is not built: it is a legal question |
| **A: the backfill on production** | The owner's explicit approval to migrate production. IT runs the read-only catalog check on production first (P0-06: `rttBackfillPreview`, `foreignLedgerRows: 0`). A rehearsal on a restored production dump (P0-02 staging) | A repeatable backfill function with a self-check, the preview, two invariants, a test world shaped like production, the upgrade check from `origin/main` with the N-1 tests, and the undo SQL in the runbook |
| **Staging and real-service E2E** | P0-02, IT | E2E on the local `gml-demo` stack (real Supabase Auth and Storage, synthetic data), twice from fresh resets |
| **Push, CI, merge, deploy** | The owner (P0-01 DevOps R-1, P0-03 PR #23, P0-05, P0-09) | Local gates on frozen checkouts; nothing pushed |
| **K: reviewed Hindi and Bhoti** | GML's reviewer, Tashi | Working drafts in the right scripts, parity tests, the review backlog list (DOC-I). No product surface claims review |
| **I: e-mail activation** | IT turning on e-mail delivery (`AUTH_EMAIL_ENABLED=true`) | A login nobody can use until an admin's "Set password" at handover, with a forced change at first sign-in. `shortcut:` an activation e-mail button once e-mail is on |
| **G: DR copies** | IT deletes the objects from the DR mirror after any deletion run | The `objectKey` in each audit row; the runbook query |
| **J: RTT cycle completion** | GML's definition of a cycle | Cycle rules the admins can configure; they stay inactive and empty until defined |
| **D: programme-scoped admins** | An owner decision (BQ-29) | Admins stay global, as today |

---

## 9. Verification plan for the final integrated commit

### 9.1 Gates

V runs on frozen, clean checkouts of the final feat commit and the final integration commit, against fresh local databases. Nothing is rerun to get a pass.

| # | Gate | feat | integration |
|---|---|---|---|
| 1 | Migrate an empty database, then a second run that applies nothing | ✓ | ✓ |
| 2 | Catalog check: manifest match, RLS on every table, no public policies or grants, no PUBLIC EXECUTE on the new functions, invariants 0 (the existing four plus `designationsNotCarriedOver`, `completionsLiveTwice`, `activeTeachersWithoutRttEnrolment` and `inactiveTeachersWithOpenRttEnrolment`) | ✓ | ✓ |
| 3 | Typecheck (4 packages); lint, 0 warnings; production build with the placeholder `DATABASE_URL` | ✓ | ✓ |
| 4 | Governance, including 186-191 and, on integration, `test_redesign_l10n_register`; scripts tests | ✓ | ✓ |
| 5 | The full behaviour suite on real Postgres, **three consecutive runs** (RTT-ALL races, completion and onboarding concurrency) | ✓ | ✓ |
| 6 | `scripts/upgrade-check.sh origin/main`: the seeded baseline migrated twice, existing rows kept, equal to a fresh schema, the baseline's N-1 tests pass | ✓ | ✓ |
| 7 | Backfill rehearsal on production-like data: on the upgrade check's upgraded baseline, run `SELECT * FROM rtt_enrolment_backfill()` twice (the second returns zeros) and record `rttBackfillPreview`. A real production dump is not available (P0-02, P0-06) | ✓ | — |
| 8 | Static checks: no `attendance.mark` in `apps/web/src`; `CONSENT_ORIGINAL_DELETION` unset in `docker-compose.yml` defaults and `scripts/demo/up.sh`; `test_190` (no secret in audit, report or logs) | ✓ | ✓ |
| 9 | Opus security review of `6af2239..final`, covering: attendance writes; the approvals scope and the revoke race; the documents API (evidence, 410); row-scope bypasses in the grid and CSV; onboarding linking and secrets; the retention gate; `effectiveRole` and WhatsApp; the completion functions (owner-only, `SKIP LOCKED`, errors isolated) | ✓ | — |
| 10 | Browser E2E: `bash scripts/demo/up.sh --reset --no-app`, production build, all Playwright projects, one worker, no retries, **twice**, each from a fresh reset. Record the total (94 before, plus the additions in 9.3) | — | ✓ |
| 11 | Look at the new screens by hand, on desktop (1366×900) and phone (Pixel 7), checking for no sideways scrolling: the read-only sheet (stanzin), `/approvals` as stanzin, the cohort completion block, the retention page, the onboarding page and report, Tashi's profile designation form | — | ✓ |

### 9.2 Role matrix to re-confirm (behaviour suites)

`proxy-role-matrix` and `api-role-matrix` stay complete. No new API route is added; onboarding and retention use server actions, and RT-21 is a page. `proxy-kept-login` covers the kept login. Each new server action has a non-admin refusal test: the attendance save, `deleteOriginalsAction`, `onboardAction`, the revoke and recheck completion actions, and the designation self-edit (owner-resolved).

### 9.3 Role-by-role E2E additions (integration, task E2E)

| Requirement | Persona | Spec | What the browser does and checks |
|---|---|---|---|
| **D: attendance by admins only** | progadmin, stanzin, deachen, rinchen, iqbal, karma, tsering, support | 03, 04, 05, 06 | **03:** progadmin opens Webinar 1 from `/admin/data/rtt-sessions` and saves marks with minutes; rows say "Marked by Demo Programme Admin". stanzin opens "View attendance": the same marks, no radios, no Save. deachen sees a read-only sheet without consent chips, and `/attendance` stays forbidden to him. **04:** progadmin marks Reading comprehension (Tsering present, Fatima late); rinchen views it read-only; tsering sees Present; iqbal has "View attendance"; karma has no attendance link. **05:** "View attendance" count for support is 0. **06:** stanzin's read-only sheet on a phone |
| **E: trainer reviews** | stanzin, superadmin, tashi, deachen, karma, rinchen | 02, 03, 06 | **02:** `/approvals` is shown for stanzin and forbidden for deachen, karma, tashi and rinchen. **03:** stanzin requests changes on attempt 1 with a comment, opens the evidence image, and sees no `/admin` link. tashi sends attempt 2; superadmin approves it. **06:** stanzin's `/approvals` on a phone |
| **B: transfer continuity** | progadmin (Fatima, no login) | 04 | Fatima's transfer from GMS Drass to GHS Kargil: both postings are kept, and the postings page's "Learning kept from earlier postings" card lists the seeded Drass subject |
| **A: auto-enrolment** | progadmin | 05 | Home's Programmes panel, RTT figure: active enrolments equal the active seeded teachers (a constant in `support.ts`, with a comment). progadmin creates a teacher in the teachers grid; the RTT-ALL cohort page lists her with source "added automatically with the teacher", and the Home figure goes up by 1 |
| **J: automatic completion** | superadmin, progadmin | 03, 05 | **03:** superadmin sees Tashi's block "Still needed: …" (the rule is inactive and not met). Recording completion without a reason is refused; with a reason it is recorded. The cohort CSV row has `completion_method` "admin". Home and the reports agree. **05 (demo B):** progadmin turns on "Demo B completion" in the grid, and the cohort page shows attendance 1 of 2. progadmin marks Sonam present at the second session; the cohort page now says "Completed automatically on <date>" and Home's Completions goes up by 1. progadmin revokes it with a reason; the enrolment is Active again and Completions goes back |
| **I: bulk onboarding** | progadmin, the new person | 05 | Download the sample. Upload 3 rows to ASCEND 0.1: a new person with an e-mail, Phuntsog (matched by name and phone, no e-mail), and a bad row. The report shows created, enrolled and one error. Re-uploading gives all unchanged. The new login is refused at sign-in. progadmin sets a first password on Users; the person signs in and lands on Settings |
| **C: multi-role deactivation** | dawa, nawang | 01, 02 | **01:** dawa's nav has Training and Inbox, and lacks Teaching, RTT, Repo, Admin, Programmes and Observation. **02:** dawa's `/teaching` and `/rtt` answer 403 and `/training` 200. nawang (`locked: true` in CAST, kept out of KEYS) is refused at sign-in with the inactive message |
| **M: draft privacy** | tsering, anjali, observer, progadmin | 02, 04 | **02:** anjali's and the observer's `/repo/outlines` lack tsering's draft; progadmin's `/teaching/plans/<draft>` is a 404, and `/admin/data/course-outlines` lacks it. **04:** tsering sees her draft and sends it; progadmin then sees it in `/approvals`. tsering's Teaching hub plans count is updated |
| **H: free-text designation** | tashi, progadmin | 03, 05 | **03:** Tashi changes her designation on `/programmes/profile`, and it shows after a reload. **05:** progadmin edits Phuntsog's designation to "DIET Coordinator" in the grid, and the cohort page and cohort CSV show it |
| **G: consent retention dry run** | superadmin, progadmin | 05 | `/admin/programmes/consent/retention` shows the gate-off sentence and **no delete button**, with rows in the state "Still taking part". The consent queue and Home's consent figure are unchanged |
| **F: session material** | rinchen, karma | 02, 04 | **04:** rinchen opens "Session material" for Reading comprehension and sees its modules. **02:** karma's `/training/material/<id>` answers not found |

### 9.4 Exit criteria

All of these hold on both final commits:
- every gate in 9.1;
- E2E passes twice;
- the security review has no open critical, high or medium finding;
- DOC-F and DOC-I describe the result, name commits and tests, and describe nothing as released;
- section 8's items are listed as open, not done.

---

## 10. Risks (short)

1. **Auto-enrolment reaches every teacher write and every test that creates teachers.** Mitigations: the `BEFORE DELETE` trigger, the fixture change, race-safe counts, and three-run gates.
2. **The production backfill rests on assumed dates and on the evidence definition.** The preview and the rehearsal come first, and undoing it is a manual data fix.
3. **New lock behaviour.** Revoking a member's last role locks her login. The lock is computed, so admins see no flag.
4. **Commit-time work for completion.** It costs nothing while no rule is active. `SKIP LOCKED` can delay a completion to the nightly sweep.
5. **Transfer continuity relies on every RTT evidence writer checking scope** (area 1 B.3). A future writer that skips `rttScope` would widen access.
6. **Rollback floors** (images only; the database is never rolled back):
   - once any original is deleted: no image older than this release;
   - once any completion rule is active: no image older than this release;
   - an older image would let trainers mark again and show drafts to staff again. Those are policy and privacy regressions, not data loss; the owner must agree before such a rollback.
7. **Operational change.** From the release on, admins take every session's attendance, and no trainer reviews until an admin ticks the flag. The release note and the demo script must say so.

---

## 11. What this plan did not verify

- **Not run.** No test or migration was run for this plan. The line numbers in the area designs are trusted, except the claims checked in section 1.
- **Port conflicts are predicted, not proven.** The conflicts listed for P1-P5 come from the feat-versus-integration diff (116 files), not from trial merges. The one exception is area 1's trial merge of BQ-20, which found a single import-line conflict.

---

## 12. Lead decisions after wave 1 (23 Oct 2026)

These amend the task rows above. Where they differ, this section wins.

| # | Finding (W1 review) | Decision | Owner |
|---|---|---|---|
| L-1 | `designationsNotCarriedOver` is held by no constraint. Today's grid and four behaviour fixtures write `designation_id` alone, so `catalog-check.test.ts` fails at random in the parallel suite (`pnpm test:behaviour`, as CI runs it). H's self-edit would also leave `designation_id` set when the text is cleared | The invariant and its firing test move out of W1. **A** (W2) removes them from `catalog-check.ts` and `catalog-check.test.ts`. **H** (W3) re-adds both, and every designation write in H (grid update, CSV import, the self-edit) also sets `designation_id = NULL`; H updates the four fixtures (`admin-ascend-participants`, `admin-ascend-participant-detail`, `programmes-participant`, `staff-pii-projection`) to write text. SD (W5) stops writing `designation_id` in the seed (already in 4.8 item 6). `_post/023`'s own raising self-check still guards the backfill itself | A, H |
| L-2 | `POST /api/documents` takes a consent hand-in from a **deactivated** ASCEND profile (`consentSubject` checks only that the profile is hers) | **E1** requires an active profile on the participant's own consent store path, with a `documents-api` case. Viewing her own earlier documents is unchanged (G, W3) | E1 |
| L-3 | `grantState` reads only rows that still exist, so a hard-deleted `programme_staff` row counts as never held and leaves the login open as an empty member | Programme roles are revoked, never deleted (architecture D.1). **DE** makes the `programme-staff` grid refuse delete through the registry's existing no-delete mechanism (as `certifications`), so the admin revokes instead. A deleted ASCEND profile is left as is: an open member login with no grants sees only Home, Inbox and Settings | DE |
| L-4 | `/repo/subjects` counts outlines and sessions with correlated subqueries in a single-table select. Drizzle drops the table name from columns in a single-table selection, so `= "id"` binds to the inner table and every count is 0. `/repo/resources` builds its subject list the same way | New small task **RS** (W2, Sonnet, Opus review) fixes both pages, adds a behaviour test with real counts, and adds area 1 M.4's `/repo/subjects` case to `teaching-draft-privacy.test.ts` | RS |
| L-5 | `admin.cohort.reason` ("Reason (needed for not completed)") is false once J3 requires a reason for both outcomes | **J3** (W4) changes that value too, beside `cohort.error.reason_required` | J3 |
| L-6 | The wave gate runs behaviour files one at a time; CI runs them in parallel | From W2 on, the wave gate also runs `pnpm test:behaviour` (parallel) once, and A's three-in-a-row acceptance uses the parallel run. A failure is classified with evidence as caused by the wave or pre-existing | lead, A |
| L-7 | Merge-time fixes done by the lead | `dashboard.viewed` documents `recordInactive`; the stale "every other role" comments in `repo/outlines/page.tsx` and `repo/page.tsx` now describe draft privacy (commit 67ea404) | lead |

## 13. Lead decisions after wave 2 (26 Oct 2026)

These amend the task rows above. Where they differ, this section wins.

| # | Finding (W2 review) | Decision | Owner |
|---|---|---|---|
| L-8 | A grid delete refused by a foreign key or a 0051 constraint shows the generic "still referenced by <table>", never the section 2.2 sentence; and `page.tsx` re-asks `guardMutation` for a refused delete without the actor, so her own closed enrolment gets the generic "locked" sentence | **RG2** (W3) maps 23503 and the 0051 names through `db-errors.ts` in `deleteRowAction`, `bulkDeleteAction` and `gridErrorQuery`, and passes the actor from `page.tsx` | RG2 |
| L-9 | Nothing holds invariant 1 (`activeTeachersWithoutRttEnrolment`) against the grid: an admin can delete an active teacher's RTT enrolment or move it to another programme, and the catalog check then fails for good | **RG2** (W3): the `programme-enrolments` entity refuses both, in en, hi and bo; the admin withdraws the enrolment or deactivates the teacher instead | RG2 |
| L-10 | `completion_rule_items_rule_fk` has no sentence and stays on the code-only list | **J2** (W4) confirms that an item takes its `programme_id` from its rule; otherwise it maps the constraint to `dbError.completionItemLink` | J2 |
| L-11 | Documents left behind by W2: `release-readiness.md` ("her own included"), `docs/audit-actions.md` (programme staff are never deleted from the grid), `decisions.md:53` (the grid refuses delete, L-3), `docs/demo/DEMO-SCRIPT.md` (about lines 73 and 106: trainers no longer take attendance) with a release note, and the area 1 A.5 runbook items (the manual undo SQL, freezing CSV imports, running `rttBackfillPreview` on production first, `SET lock_timeout` before re-running `rtt_enrolment_backfill()` by hand) | **DOC-F** (W8) | DOC-F |
| L-12 | A's `up.sh --reset` removed the corrupted `gml-demo` stack and could not start a new one: `npx --no-install supabase` wants CLI 2.122.0, which is not installed. A also followed the plan over the computed brief: backfill rows use source `backfill`, and an inactive teacher with RTT records gets one withdrawn row with assumed dates (PLAN 7.1 items 2 and 6) | The lead restores the demo stack before W7 (E2E). The backfill behaviour stands as built | lead |
| L-13 | `ui-rtt-quiz-a11y` picked any subject pill; with auto-enrolment a parallel file's subject can appear and vanish between the test's two renders | The lead made the test use its own world's subject | lead |

## 14. Lead decisions after wave 3 (26 Oct 2026)

These amend the task rows above. Where they differ, this section wins.

| # | Finding (W3 review) | Decision | Owner |
|---|---|---|---|
| L-14 | A lapse can still be lost: when a sweep, an activation or another writer holds an enrolment and inserts a completion from evidence that a correction then voids, and the correction commits first, the correction's lapse check cannot see the uncommitted completion, and no sweep checks lapses. Every writer of `enrolment_completions` other than `_post/025` must also lock the enrolment row before it writes | **J3** (W4) makes the nightly sweep (or `completion_recheck`) flag lapses on completed enrolments too, so a lost lapse is flagged within a day, in J3's own `_post/026` (J3 is W4's only `_post` owner), with a SQL case; J3's app writers lock the enrolment first | J3 |
| L-15 | B's "kept" means "started, and outside her current place", so a teacher who never moved sees "Started at an earlier school" when a subject she started is re-scoped elsewhere. This follows the plan's `keptRttSubjects` | Stands as built. **DOC-F** (W8) records it in `decisions.md` and the rtt-subjects help text | DOC-F |
| L-16 | Merge-time fixes by the lead | `_admin-fixture.ts` drops a teacher's enrolments in the statement that deactivates her (no momentary invariant break, also in replica mode; P2's root cause); the `catalog-check.ts` comment describes L-9; `programmes.profile.intro` says she can change her designation there (en; hi and bo machine drafts); `docs/audit-actions.md` loses the `designations.bulk_*` rows and lists the designation as free text | lead |
| L-17 | `e2e/05-admin.spec.ts` on integration asserts the literal 10 seeded active teachers | **E2E** (W7) names it `SEEDED_ACTIVE_TEACHERS` in `tests/e2e/support.ts` and asserts against it | E2E |

## 15. Lead decisions after wave 4 (26 Oct 2026)

These amend the task rows above. Where they differ, this section wins.

| # | Finding (W4 review) | Decision | Owner |
|---|---|---|---|
| L-18 | J2's grid: one CSV file could turn on two overlapping closing rules (the overlap check and its advisory lock ran outside the CSV's write transaction); a task or session that an ON rule lists could be moved to another cohort from its own grid; a rule asking for attendance with no session listed could be turned on and never met; a requirement could be added to a rule just as it was turned on | The lead's follow-up **LA** puts the overlap check inside every write transaction, refuses the cohort move while an ON rule lists the row, and refuses turning on a rule that asks for attendance but lists no session (one new key, `validation.completionRuleNoSessions`; en final, hi and bo machine drafts). These guards run inside the write transaction (the grid edit and each CSV line), so a refused grid turn-on is a form error that keeps what was typed. Accepted, with no data at risk: a requirement added by a grid create or CSV insert at the moment its rule is turned on (create runs its rules before its transaction), and a lock-order deadlock between a CSV and a grid edit of the same rules, which Postgres detects and aborts visibly | lead (LA) |
| L-19 | J2 added `entities.completion-rule-items.columns.programmeId` and `help.programmeId` (en, hi, bo) outside L0 | Accepted; hi and bo stay machine drafts | lead |
| L-20 | Revoking an administrator's completion filed under no rule reopens the enrolment, and if she meets an active closing rule the reopen's recheck completes her again automatically | Stands: completion is automatic whenever a configured rule is met (AP-J). Only the revoked record's own rule never records it again. J3 corrected the comments | J3 |
| L-21 | Test isolation: `assignments.test.ts` and `documents-api.test.ts` injected audit_log faults matching other files' rows (one parallel failure on integration); `admin-db-errors-programme-rules.test.ts` still listed `completion_rule_items_rule_fk` as code-only; `docs/audit-actions.md` lacked the completion-rule CSV rows | The lead's follow-up **LB** scopes every fault to its own rows, moves the constraint to the mapped table with a raising case, and adds the four audit rows | lead (LB) |
| L-22 | `tests/e2e/05-admin.spec.ts:182` on integration still selects `select[name=designationId]`; H made the designation free text | **E2E** (W7) fills the text field instead | E2E |

## 16. Lead decisions after wave 5 (27 Oct 2026)

These amend the task rows above. Where they differ, this section wins.

| # | Finding (W5 review) | Decision | Owner |
|---|---|---|---|
| L-23 | Two Sonnet-built commits (J4 `a531fb9`, SD `5771f12`) carry a Sonnet co-author line where the brief asked for the Opus line | Stands: the line names the model that wrote the commit, so it is accurate. History is not rewritten | lead |
| L-24 | The admin hub has no onboarding link | Stands: onboarding is linked from `/admin/programmes` beside consent and reports (PLAN section 1); the hub lists neither reports nor onboarding on either branch | lead |
| L-25 | `tests/e2e/03-ascend.spec.ts:385` (integration) records a completion without a reason, which J3 now refuses | **E2E** (W7) gives the reason | E2E |
| L-26 | L-12 follow-up: SD restored the `gml-demo` stack with the cached Supabase CLI 2.117.0 and seeded the section 4.8 data twice cleanly; both completion rules are off and no completion exists, so E2E can turn one on live | Done; the stack stays up for W7 | SD |

## 17. Lead decisions after the gate-9 security review, V and the UAT (29 Oct 2026)

These amend the task rows above. Where they differ, this section wins. The evidence is in `D:/GML/.tmp/lead-scripts/finish-code-result.json` (the security fixes and their review), `final-v1-result.json` (V attempt 1), `uat-result.json` and `D:/GML/.tmp/uat/UAT-REPORT.md` (the UAT), and `uat-fixes-final-result.json` (the UAT fixes, their review and the counted V); `test-evidence.md` gives the figures.

| # | Finding | Decision | Owner |
|---|---|---|---|
| L-27 | completion#0 (gate 9, medium): the commit-time lapse check compared a completion with its rule as it is now. A rule changed while off, or a listed session cancelled, restored or moved, flagged people completed under the old rule as "requirements no longer met" at their next write; `_post/026`'s sweep guessed whether the rule had changed, and the guess was wrong both ways | A completion keeps what counted for her when it was recorded: every listed phase, her cohort's listed tasks and her cohort's listed sessions that were held (`_post/027`, `completion_rule_requirements`, stored as `evidence.requirements`). A lapse is judged over exactly those items by her own records alone (`completion_requirements_status`). Changing a rule, its items or its sessions (cancel, un-cancel, reschedule) never flags anyone; only a correction to her own records can. Refusing session edits while a rule lists the session was rejected: an admin must be able to cancel a session that did not take place. `decisions.md` J item 6 changes to match, and `docs/audit-actions.md`'s `completion_lapsed` figures are the figures of what she was recorded on. Task SX-SQL, 6a7215b (48db843, 1570b1c, 06d52ec); tests `completion-rules-sql`, `test_191` | SX-SQL |
| L-28 | completion#1 (gate 9, low): after a `--no-acl` restore the every-deploy lane put back the revokes of `_post/001` to `004` and `013`, not those of the completion functions, and nothing failed while PUBLIC could run one | `_post/always/002` revokes EXECUTE from PUBLIC (and, on Supabase, from anon and authenticated) on every app function in `public`, on every deploy; catalog-check fails while PUBLIC may run one (invariant `appFunctionsExecutableByPublic`). Production reads 4 there before this release (`audit_log_block_mutations`, `class_carries_students`, `learner_follows_class`, `sync_class_students_count`, which no `_post` file revoked); the first deploy brings it to 0 and prints one NOTICE for each (`release-runbook.md` steps 1, 7 and 8). QR-03 and SC-03 are built. SX-SQL 3c8327b, 6e70f81 (README-deploy's DR step); tests `function-privileges-every-deploy` (new), `catalog-check` | SX-SQL |
| L-29 | onboarding#0 (gate 9, medium): the JavaScript name key and the SQL fold treated non-ASCII whitespace differently, so a name pasted with a no-break space made a second person and a second open enrolment in one programme | One whitespace fold for names in JavaScript and SQL (`nameKey` / `nameKeySql` over `NAME_SPACES`), used by onboarding, the grid CSV and an account request's roster match; new names are stored with plain spaces. No data migration. A NUL in an onboarding cell refuses only its own line, by its column (baa96be). Residuals: known lows b and d. SX-ONB 35826ac (9dcddc2, f1d5943, baa96be); tests `ascend-onboarding`, `admin-csv-import-twice`, `admin-ascend-participants`, `account-request-approve` | SX-ONB |
| L-30 | identity#0 (gate 9, medium): a kept login (teacher record inactive, a live programme role) could still stream the classroom, observation and mentorship videos she uploaded as a teacher | The uploader shortcut applies only to legacy roles, or to the generic WhatsApp clips credited to her: a kept login gets 404 on `/api/media/playlist/<id>` and `/api/videos/<id>/status` and `/event` for every video she uploaded on the teacher or mentor pages, and being the uploader no longer waives a section password for her. An administrator retrieves a recording for her. Reactivating her record restores her teacher access. Residual: known low c. SX-ID d24eac2 (ef8effa, 75717e4); tests `role-deactivation-live-grants`, `test_186` | SX-ID |
| L-31 | rowscope#0 (gate 9, medium): deleting a teacher turned her unsent plans into programme outlines every administrator, mentor and observer could read. rowscope#1 (low): moving a session that uses a lesson of a teacher's draft to another teacher skipped the secret-link check. rowscope#2 (low): an owner typed into the course-outlines grid answered whether a hidden draft held that subject, grade and term | Deleting a teacher deletes her unsent plans and their lessons (`_post/028`, trigger `teachers_drop_draft_plans`); the delete's confirmation names them. There is no rollback recipe: the trigger is never dropped or disabled by hand (198577a, L-34). Changing a session's teacher re-runs the secret-link check. Admins cannot write `ownerTeacherId` through the grid or CSV (`validation.outlineProgrammeOnly`); a sent plan written back exactly as stored imports unchanged. SX-SCOPE b5f9524 (f6c6bd5, 778cba3, 6c4ef09); tests `admin-draft-plans-grid`, `teaching-draft-privacy`, `seed-after-purge`, `test_187` | SX-SCOPE |
| L-32 | W7: both CSPs sent `upgrade-insecure-requests` on a plain-http origin, so a phone on the demo's wifi loaded no script, and on localhost the locked menu's redirected prefetches went to https and failed. An http `APP_URL` passed preflight | `upgrade-insecure-requests` is sent only when the site is served over https (`isSecureOrigin`, the rule the session cookie's Secure flag follows). `preflight.sh` fails an `APP_URL` that is not `https://` on a public `DOMAIN`, and warns on localhost. 195ccca and 174e2ea on integration, cherry-picked to feat as b5c1d0f and 216ced0; tests `csp`, `scorm-content`, `preflight-sh`, `test_180` | E2E fix |
| L-33 | W7's first full E2E run on 919f081: 94 passed, 1 failed (`05-admin.spec.ts:90`, `page.goto /programmes` net::ERR_ABORTED), 24 not run (`D:/GML/.tmp/w7-run1.log`) | Environmental. The abort came between two Windows low-virtual-memory events (System event 2004 at 13:12:06 and 13:17:23 IST; the step ran at 13:15:35) and was not reproduced: 0 aborts in 60 gotos with 119 failed https requests landing while they were pending. The full E2E then passed 119/119 on 195ccca (`D:/GML/.tmp/e2e-fix-implementer/e2e-fix1.log`). The locked sidebar's prefetch of Home and Inbox (two 307s per page while a login must change her password) is left as is | lead |
| L-34 | `teaching-attendance-csv` flaked in the w1 and sx-int parallel gates: two children with the same roll number and name in different sections came back in physical row order. The security delta review found that `_post/028`'s header gave a rollback recipe that would silently reopen rowscope#0 | `roster()` orders by roll number, name, section, then id; `_post/028`'s header says the database is never rolled back and why the trigger must stay (198577a) | lead |
| L-35 | Gate 9 (section 9.1) asks for a security review of `6af2239..final` | Met by the review of 6af2239..7b35855 (7 findings: completion#0, onboarding#0, identity#0 and rowscope#0 medium; completion#1, rowscope#1 and rowscope#2 low; all fixed and verified, L-27 to L-31) plus the delta review of 7b35855..216ced0 and the integration port a4ab8a2 (2 lows, 0 medium: `_post/028`'s rollback recipe, removed in 198577a, and known low b). 198577a and 81abba0 are small lead changes. The UAT-fix review (`uat-fixes-final-result.json`, review) covered e4b1fc0's security questions: no open redirect in `x-action-redirect`, and a non-action POST takes the old path unchanged | lead |
| L-36 | A V failure that the evidence shows the machine caused | It is recorded as environmental, with its evidence, and not rerun to a pass. A single-file run afterwards is evidence only, never a replacement result | lead |
| L-37 | V attempt 1, integration 9788498, gate 5 run 3: `teach-back-approval` failed in `_rtt-world`'s cleanup with `terms_phase_id_phases_id_fk` (23503) | A test-isolation defect, not a product defect: `teacher-transfer.test.ts` put its term under whichever RTT phase existed, here another file's world phase. It now makes its own RTT phase (81abba0): with teach-back-approval, rtt-attendance-marking and admin-csv-import at concurrency 4, 36/36 three times | lead |
| L-38 | Attempt 1 ran the behaviour suite at node's default concurrency; 6 of its 7 integration failures came at the machine's commit limit (46,231 of 46,968 MB committed, 16,448 MB paged pool) | V's behaviour runs use `--test-concurrency=4` on this machine (`gate.sh --concurrency 4`). A standard CI runner runs 1 to 3 files at once | lead |
| L-39 | V attempt 2 (feat 81abba0, integration 70b137b) | The PC was rebooted during it: feat gates 1 to 6 were green (`gate-logs/v2-feat-summary.txt`); integration was cut off after behaviour run 1 (1,947 tests, 1,917 pass, 0 fail; `gate-logs/v2-int-summary.txt`). Recorded as it happened and not counted | lead |
| L-40 | The UAT of every feature on integration 70b137b (`D:/GML/.tmp/uat/UAT-REPORT.md`) found one critical defect, LC-D2: a refused Server Action was rewritten to `/forbidden`, Next 16 forwarded it back to the page, and the server sent the request to itself until it ran out of connections (5,081 to 10,053 open connections and 4,149 errors in about five minutes) | Fixed in `proxy.ts`: a refused Server Action gets an empty response with `x-action-redirect` (401 to sign-in, 403 to Settings for a login that must change its password, or back to the page for a role refusal), so the browser does a full page load, which meets the usual rules (e4b1fc0; `proxy-role-matrix` posts an action for every prefix and role, red before the fix). The must-change branch's test is 29fad53 (`auth-initial-password`), from the UAT-fix review | lead |
| L-41 | The UAT's 14 mediums | The before-the-demo mediums are fixed: M1 the demo's RTT learning material (task/uat-seed, 2919a09), M2 a refused attendance save keeps what was typed and names the row, with WT-05 (task/uat-attendance, 1ed0f69), M3 the onboarding report counts enrolments (task/uat-onboarding, 6734fcd), M4 the mentor card's last meeting is the latest one held, with MEN-D4 (task/uat-mentoring, b515574); and WT-09 and WT-04 on integration (task/uat-ui, e77bf2f). They reached integration as P6 part 5 (97bd41c), with the E2E edits the fixes needed. The other ten mediums (M5 to M14) and the lows wait until after the demo, in the order of UAT-REPORT section 7 "Can wait"; each is open | lead |
| L-42 | Which V counts for 9.4 | The run after the UAT fixes, on feat b515574 and integration e77bf2f: gates v4-feat and v4-int (gates 1 to 8), E2E twice (119/119 each), the on-screen re-check of every fixed defect and the hand check (`uat-fixes-final-result.json`). Attempts 1 and 2 and the UAT's own gate are recorded as history in `test-evidence.md` | lead |
| L-43 | task/uat-ui changed integration's redesigned files, which feat does not have | feat keeps two UAT lows that only integration fixes: the Forbidden page's "Go home" link is unreadable on feat (`globals.css`'s unlayered `a` rule) and feat's Create account form keeps the starting password after success. Integration, which is what is demonstrated and released, has both fixes | lead |

**W9 is done:** P6 parts 1 to 5 (a9835a6, a4ab8a2, 9788498, 70b137b, 97bd41c, then e77bf2f for task/uat-ui) and V (L-42). DOC-F part 2 (this section and the documents it names, on `task/doc-f2`) and DOC-I part 2 (the feature list after V and the UAT, WT-14, and the i18n backlog's missing keys; e8a9cd9 and d6af758 on `task/doc-i2`) still have to reach integration through the lead's next P6 merge. Both change documents only (`test-evidence.md`, "Exit criteria"). Nothing is pushed, merged into `main` or deployed; section 8's items stay open.

### 17.1 Owner decisions, open

None of these blocks the demo. Until the owner answers, the app keeps the behaviour in the "Today" column.

| # | Question | Today | Options | Where it shows |
|---|---|---|---|---|
| OD-1 | M7: may the admin who filed a first paper consent form also verify it? | Allowed, for a first form and for a correction alike | (a) the "another admin verifies" rule (`decisions.md` G item 1) covers corrections only: the app then refuses an admin verifying a correction she uploaded, and first forms stay as today; (b) it covers every admin upload, first forms included, and another admin verifies demo step 1.3's form | DEMO-SCRIPT 1.3; UAT M7 |
| OD-2 | OBS-D2: should a blank form entered on a teacher's behalf say so? | The filled form says "on behalf of the teacher"; the blank one does not. A mentor who enters the reflection cannot then sign that cycle off | (a) the blank form says it too; (b) leave it | UAT section 3.5 |
| OD-3 | ASC-D2: should attempt 2 start with attempt 1's answer filled in? | Attempt 2 starts empty; each attempt keeps its own files | (a) copy the answer and link into attempt 2 (files stay with attempt 1); (b) leave it | DEMO-SCRIPT 4.3 |
| OD-4 | SET-D6: should marking a session that has not happened yet warn? | Allowed with no warning; such marks count only once the session is held | (a) a warning that does not block; (b) leave it | UAT section 3.5 |
| OD-5 | TR-D10: should the demo schools get a school type, so the trainer-certification warning can be shown both firing and not? | No demo school has a type, so the warning fires for every demo teacher | (a) `seed_demo.ts` gives some schools a type; (b) leave it | UAT section 3.5 |
| OD-6 | The audit log shows administrators that a teacher has an unsent plan (known low a) | Shown | (a) leave `subjectId`, `grade`, `term`, `copiedFrom` and `outlineId` out of the `teaching.plan.*` and `teaching.lesson.*` metadata while `approval_status = 'draft'`, and record them when she sends it (about 6 lines; the bare fact that a draft exists still shows); (b) `/admin/audit` and its export leave out those rows while the outline is a draft or deleted (a join in two queries, and a rule for deleted drafts' history); (c) accept it | `/admin/audit`, `/api/admin/audit/export` |

### 17.2 Known lows, open

None of these blocks 9.4: no critical, high or medium finding is open. Each stays open until closed as its row says.

| # | Low | What closing it needs |
|---|---|---|
| a | Audit-log disclosure of unsent plans: `/admin/audit` and its export show `programme_admin` and `super_admin` that a teacher has an unsent plan, with its subject, grade and term (`teaching.plan.created` and `.updated` metadata, `teaching.lesson.*` `outlineId`; `teaching/plans/actions.ts`). Against area 1 M.3 | The owner's choice (OD-6), then its code and the `docs/audit-actions.md` rows |
| b | Name folding does not remove invisible format characters (U+200B to U+200D, U+2060, U+00AD) or compose Unicode (NFC against NFD), so such a name still makes a second profile. `resolveReferenceNames`' case fold of U+0130 and of a final sigma answers "no record named that" (fails closed) | `normalize(NFC)` and a format-character strip in `nameKeySql`, `nameKey` and `personName` together, with a code-point test; a zero-width space that replaces a space stays unmatched even then |
| c | A generic WhatsApp clip a kept login sent while she was a teacher (no code, or a refused one) stays reachable to her by id on `/api/media/playlist/<id>` and `/api/videos/<id>/status` and `/event`; no page lists it for her | A column recording the role she sent it as (a migration) |
| d | The grid CSV import (`admin/data/[entity]/csv.ts`) answers a U+0000 in a link-name or duplicate-key cell with a generic server error for the whole file; nothing is written (fails closed) | A per-line NUL refusal like onboarding's (`adminData.import.nulCharacter` in en, hi and bo) and a case in `admin-csv-import` |
| e | catalog-check does not check that required triggers exist and are enabled (`teachers_drop_draft_plans`, and those of `_post/024` and `_post/025`) | An invariant per required trigger (`pg_trigger`, `tgenabled <> 'D'`) |
| f | `_post/027` was edited in place before release, and the `_post` ledger is by file name: a scratch or demo database that applied an earlier 027 keeps the earlier functions until it is reset (`scripts/demo/up.sh --reset`). No released database has any 027 | Nothing on production; reset any scratch or demo database migrated from task/sx-sql before 06d52ec |
| g | The two feat-only UAT lows of L-43 (Go home unreadable; the Create account form keeps the starting password) | Port task/uat-ui's `globals.css` and `create-user-form.tsx` changes to feat, if feat is ever shown alone |
| h | Lows the UAT fixes and their review left open: (1) `rtt.marking.error.not_on_roster` still says "teachers" on a cohort sheet, for a crafted post or a race; (2) after a refused attendance save each radio's coloured pill shows the saved mark while the radio and the minutes show what was typed, and the minutes box at fault is not highlighted (the message names the person); (3) the remount of a minutes box that had focus when Enter was pressed has no behaviour test (the re-check covered it on screen); (4) `mentor_pairings.last_meeting_at` is still written but no screen reads it, and it lags behind time until the pairing's next meeting change; (5) in Hindi a pairing with no meetings reads "0 बैठक", as the headline strings already do; (6) an "Enrolled" onboarding row also says "Enrolled in this cohort" (accepted); (7) integration: `.gml-btn-ink` is now redundant, the unlayered `h1` to `h4` weight rule can still override `font-*` utilities, and about 23 links with their own Tailwind colour now show it instead of teal; (8) integration: once Create account is pressed the admin cannot read the password from the form, so she notes it first (DEMO-SCRIPT 12.5), and resetting "Link to" from Teacher or Mentor was not tried; (9) no committed test covers `seed_demo.ts` (the proof is scratch, `D:/GML/.tmp/uf-seed/`), and its reading links to Wikipedia, an outside site; (10) the UAT fixes' hi and bo strings are machine drafts (listed in integration's `docs/i18n-review/existing-strings-backlog.md`), and that file's "admin.json: 119 added" totals were not raised for `onboarding.enrolledInCohort` | (1) a cohort wording of the message; (2) the pill follows the radio, and the box is marked; (3) a browser test; (4) drop or recompute the column in a later contract release; (5) Tashi's review; (6) none; (7) remove the class and layer the rule; (8) none, and a check of Link to; (9) a behaviour test of the demo seed, and a local reading if the demo must run offline; (10) Tashi's review and the backlog's totals |
| i | Two cosmetic faults the re-check found: every RTT reading on the subject page carries a hard-coded "PDF" badge, the seeded Wikipedia link included (the UAT's RL-D9, seen again on the new link; `rtt/subject/[id]/page.tsx`; visible at DEMO-SCRIPT 8.1, which tells the presenter); the consent retention page's back link has no arrow (`admin/programmes/consent/retention/page.tsx`) | A badge by the reading's kind; the arrow every other back link has |
