// The completion configuration grid (spec 172 AP-J; PLAN 4.6 J2, area 3 4.4 and
// 4.6): the "Completion rules" and "Completion requirements" data tables, with
// which a programme admin says what completes a programme.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - both tables are written by programme_admin and super_admin only, and
//     every other login (and nobody signed in) is sent away, for the grid and
//     for a CSV; each write is audited INSIDE its transaction;
//   - a rule created without a percentage asks for 80, is off, and records who
//     made it; a cohort of another programme, an out-of-range percentage and a
//     name the programme already has are refused in words; an RTT rule that
//     closes enrolments is refused in words, before the CHECK (grid and CSV);
//   - a requirement is exactly one phase, task or session; its programme is its
//     RULE's on every write (PLAN L-10: so completion_rule_items_rule_fk cannot
//     fire from an item), whatever programme the row carries; a phase, task or
//     session of another programme is refused in words; a task or session of
//     another cohort than the rule's is refused; no phase on an RTT rule; the
//     same requirement twice is refused;
//   - a rule's programme is not changed while it lists requirements (the key
//     that ties them, said in words); nor is it given, or turned on with, a
//     cohort that a task or session it lists is not for;
//   - turning a rule on needs a requirement, a session needs an attendance
//     above 0, and an attendance above 0 needs a session that is not
//     cancelled; no two ON rules that close enrolments overlap (same programme,
//     and either's cohort empty or both the same), while a cycle rule may, and
//     of two turned on at the same moment, or by two lines of one CSV, only one
//     goes on;
//   - while a rule is ON only its On switch and its name change, its
//     requirements are not added, moved, changed or deleted, and it is not
//     deleted; turned off, all of that is allowed again; a task or session it
//     lists keeps its cohort, in the grid and a CSV; a requirement removed as
//     the rule is turned on waits for it, and is refused;
//   - a CSV line that turns a rule on, or moves a task or session, is judged
//     again as it is written, so another admin's write landing after the file
//     was first read is seen;
//   - a task or session a rule lists is not deleted, and a rule with
//     completions is kept: the grid says so in English, Hindi and Bhoti;
//   - a CSV names the rule, phase, task, session, programme and cohort, and the
//     same rules judge each line.
//
// Executed: the registry; the real grid actions, grid pages and CSV import as a
// signed-in user, against Postgres. Every rule is made in a tracking programme
// of the test's own, which no other file's enrolment belongs to, so a rule
// turned on here completes nobody else, and every row is removed again.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { getTableName } from "drizzle-orm";
import type { Client } from "pg";
import { connect, needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, request, withAppRouter, decodeEntities } from "./_ui.js";
import { trainingWorld, type TrainingWorld } from "./_training-admin-world.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { exportRolesFor } from "../../apps/web/src/admin/access.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

const RTT = "00000000-0000-0000-0000-000000000101";
const LOCALES = ["en", "hi", "bo"] as const;
type Locale = (typeof LOCALES)[number];

const msg = (locale: Locale, key: string): string => {
  const v = `adminData.${key}`.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${key} is not a message`);
  return v as string;
};
const NO_NAMES = /violates|constraint|completion_rule|_fk\b|_uq\b|_check\b/i;

type State = { ok?: boolean; error?: string; fields?: Record<string, string>; fieldErrors?: Record<string, string> };
const create = async (slug: string, values: Record<string, string>): Promise<State> =>
  (await (await actions()).createRowAction(undefined, form({ entitySlug: slug, ...values }))) as State;
const update = async (slug: string, rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await actions()).updateRowAction(undefined, form({ entitySlug: slug, rowId, ...values }))) as State;
const as = (id: string, role: string) => signIn({ id, role });

/** Where a grid delete of `rowIds` sent the operator: one row, or the bulk toolbar's. */
async function deleteLocation(entity: string, rowIds: string[], bulk = false): Promise<string | null> {
  const { deleteRowAction, bulkDeleteAction } = await actions();
  return redirectOf(
    bulk ? bulkDeleteAction(form({ entitySlug: entity, rowIds })) : deleteRowAction(form({ entitySlug: entity, rowId: rowIds[0]! })),
  );
}

/** The query a refused grid delete was sent back with, or null when it deleted. */
async function deleted(entity: string, rowIds: string[], bulk = false): Promise<URLSearchParams | null> {
  const location = await deleteLocation(entity, rowIds, bulk);
  return location === null ? null : new URL(location, "http://x").searchParams;
}

/** The grid page for `entity` with this query, as HTML. */
async function gridHtml(entity: string, query: Record<string, string> = {}): Promise<string> {
  const { default: AdminGridPage } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
  request.cookies = { "gml-device": "desktop" };
  return render(withAppRouter(await AdminGridPage({ params: Promise.resolve({ entity }), searchParams: Promise.resolve(query) })));
}

/** The grid page's red banner for this query, as text, or null without one. */
async function banner(entity: string, query: URLSearchParams): Promise<string | null> {
  const m = /data-testid="grid-error"[^>]*>([^<]*)</.exec(await gridHtml(entity, Object.fromEntries(query)));
  return m ? decodeEntities(m[1]!) : null;
}

type Scene = TrainingWorld & {
  code: string;
  other: string;
  /** A cohort of the other programme (the training world's `otherCohort` is the tracking programme's second). */
  foreignCohort: string;
  phase1: string;
  phase2: string;
  otherPhase: string;
  taskAll: string;
  taskC1: string;
  taskC2: string;
  otherTask: string;
  sessionC1: string;
  sessionC2: string;
  otherSession: string;
};

/** A tracking programme with two cohorts (the training world), another programme, and a phase, tasks and sessions in each. */
async function scene(f: Fixture, t: string): Promise<Scene> {
  const w = await trainingWorld(f, t);
  const code = t.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase();
  const other = await f.row("programmes", { code: `O${code}`, name: `Other ${t}`, workflow: "tracking" });
  const foreignCohort = await f.row("cohorts", { programme_id: other, code: "C1", label: `OC ${t}` });
  const phase = (label: string, sequence: number, programme = w.programme) => f.row("phases", { label: `${label} ${code}`.slice(0, 24), sequence, programme_id: programme });
  const phase1 = await phase("P1", 1);
  const phase2 = await phase("P2", 2);
  const otherPhase = await phase("OP", 1, other);
  const task = (title: string, programme: string, cohort: string | null) =>
    f.row("assignments", { programme_id: programme, cohort_id: cohort, title: `${title} ${t}` });
  const taskAll = await task("Plan", w.programme, null);
  const taskC1 = await task("Reflection C1", w.programme, w.cohort);
  const taskC2 = await task("Reflection C2", w.programme, w.otherCohort);
  const otherTask = await task("Other plan", other, null);
  const sessionC1 = await w.session(5, w.cohort);
  const sessionC2 = await w.session(6, w.otherCohort);
  const otherSession = await f.row("rtt_sessions", { programme_id: other, cohort_id: foreignCohort, sequence: 1, title: `OS ${t}`, scheduled_at: new Date(Date.now() + 86_400_000) });
  // Registered after the parents, so it runs before they are removed (cleanup runs last-registered first).
  f.defer(`DELETE FROM completion_rules WHERE programme_id = ANY($1::uuid[]) OR (programme_id = $2 AND label LIKE $3)`, [[w.programme, other], RTT, `%${t}`]);
  return { ...w, code, other, foreignCohort, phase1, phase2, otherPhase, taskAll, taskC1, taskC2, otherTask, sessionC1, sessionC2, otherSession };
}

const ruleRow = async (c: Client, id: string) =>
  (await c.query(`SELECT programme_id, cohort_id, label, closes_enrolment, min_attendance_pct, active, created_by_user_id FROM completion_rules WHERE id = $1`, [id])).rows[0] as Record<string, unknown> | undefined;

/** The rule's id by its name in `programme`. */
const ruleId = async (c: Client, programme: string, label: string): Promise<string> =>
  (await c.query(`SELECT id FROM completion_rules WHERE programme_id = $1 AND label = $2`, [programme, label])).rows[0]?.id as string;

/** A rule as the grid's edit form posts it back, with `change` applied. */
async function editRule(c: Client, id: string, change: Record<string, string>): Promise<State> {
  const r = (await ruleRow(c, id))!;
  return update("completion-rules", id, {
    programmeId: String(r.programme_id),
    cohortId: r.cohort_id ? String(r.cohort_id) : "",
    label: String(r.label),
    closesEnrolment: String(r.closes_enrolment),
    minAttendancePct: String(r.min_attendance_pct),
    active: String(r.active),
    ...change,
  });
}

/** A requirement as the grid's edit form posts it back, with `change` applied. */
async function editItem(c: Client, id: string, change: Record<string, string>): Promise<State> {
  const r = (await c.query(`SELECT rule_id, phase_id, assignment_id, rtt_session_id FROM completion_rule_items WHERE id = $1`, [id])).rows[0];
  return update("completion-rule-items", id, {
    ruleId: r.rule_id,
    programmeId: "",
    phaseId: r.phase_id ?? "",
    assignmentId: r.assignment_id ?? "",
    rttSessionId: r.rtt_session_id ?? "",
    ...change,
  });
}

/** A task as the grid's edit form posts it back, with `change` applied. */
async function editTask(c: Client, id: string, change: Record<string, string>): Promise<State> {
  const r = (await c.query(`SELECT programme_id, cohort_id, phase_id, kind, title, requires_review, required_for_completion, active FROM assignments WHERE id = $1`, [id])).rows[0];
  return update("assignments", id, {
    programmeId: r.programme_id,
    cohortId: r.cohort_id ?? "",
    phaseId: r.phase_id ?? "",
    kind: r.kind,
    title: r.title,
    requiresReview: String(r.requires_review),
    requiredForCompletion: String(r.required_for_completion),
    active: String(r.active),
    ...change,
  });
}

/** A session as the grid's edit form posts it back, with `change` applied. */
async function editSession(c: Client, id: string, change: Record<string, string>): Promise<State> {
  const r = (await c.query(`SELECT programme_id, cohort_id, phase_id, sequence, title, type, scheduled_at, status FROM rtt_sessions WHERE id = $1`, [id])).rows[0];
  return update("rtt-sessions", id, {
    programmeId: r.programme_id,
    cohortId: r.cohort_id ?? "",
    phaseId: r.phase_id ?? "",
    sequence: String(r.sequence),
    title: r.title,
    type: r.type ?? "in_person",
    scheduledAt: (r.scheduled_at as Date).toISOString(),
    status: r.status,
    ...change,
  });
}

/** A rule made through the grid; fails the test when the grid refuses it. */
async function makeRule(c: Client, w: Scene, label: string, values: Record<string, string> = {}): Promise<string> {
  const made = await create("completion-rules", { programmeId: w.programme, label, closesEnrolment: "true", ...values });
  assert.equal(made.ok, true, `${label}: ${JSON.stringify(made)}`);
  return ruleId(c, values.programmeId ?? w.programme, label);
}

/** A requirement made through the grid; fails the test when the grid refuses it. */
async function makeItem(c: Client, rule: string, kind: "phaseId" | "assignmentId" | "rttSessionId", id: string): Promise<string> {
  const made = await create("completion-rule-items", { ruleId: rule, [kind]: id });
  assert.equal(made.ok, true, `${kind}: ${JSON.stringify(made)}`);
  const col = { phaseId: "phase_id", assignmentId: "assignment_id", rttSessionId: "rtt_session_id" }[kind];
  return (await c.query(`SELECT id FROM completion_rule_items WHERE rule_id = $1 AND ${col} = $2`, [rule, id])).rows[0].id as string;
}

type Audit = { action: string; user_id: string | null; metadata: Record<string, unknown> };
const auditOf = async (c: Client, entityType: string, entityId: string): Promise<Audit[]> =>
  (await c.query(`SELECT action, user_id, metadata FROM audit_log WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at, id`, [entityType, entityId])).rows;

const count = async (c: Client, sql: string, params: unknown[]): Promise<number> => (await c.query(sql, params)).rows[0].n as number;

/**
 * A CSV import with `between` run once, after its first reading has judged the file's first line and
 * before its write pass: another admin's write landing in that gap.
 */
async function importWithWriteBetween(slug: string, file: string, between: () => Promise<void>) {
  const { importCsv } = await csv();
  const entity = ADMIN_ENTITIES[slug]!;
  const validate = entity.validate!;
  let done = false;
  entity.validate = async (...args) => {
    const judged = await validate(...args);
    if (!done) {
      done = true;
      await between();
    }
    return judged;
  };
  try {
    return await importCsv(slug, file);
  } finally {
    entity.validate = validate;
  }
}

/** Resolves once a statement reading a completion rule FOR SHARE waits for a lock, or after five seconds. */
async function waitingForRuleRow(c: Client): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const { rows } = await c.query(
      `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%from "completion_rules"%for share%' LIMIT 1`,
    );
    if (rows.length) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

// ── The registry and who may write ───────────────────────────────────────────

test("both tables are admin-only data tables audited inside the write; an item's programme is a field only because the column is NOT NULL", () => {
  for (const [slug, table, prefix] of [
    ["completion-rules", "completion_rules", "completion_rules"],
    ["completion-rule-items", "completion_rule_items", "completion_rule_items"],
  ] as const) {
    const e = ADMIN_ENTITIES[slug];
    assert.ok(e, `${slug} is not registered`);
    assert.equal(getTableName(e.table), table);
    assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"], slug);
    assert.deepEqual([...(e.mutateRoles ?? [])].sort(), ["programme_admin", "super_admin"], `${slug}: mutate roles are stated, not inherited`);
    assert.deepEqual([...exportRolesFor(e)].sort(), ["programme_admin", "super_admin"], slug);
    assert.equal(e.auditInTransaction, true, slug);
    assert.equal(e.auditName, prefix, `${slug}: a hyphenated slug needs an auditName (docs/audit-actions.md)`);
    assert.equal(e.gate, undefined, slug);
  }
  const rules = ADMIN_ENTITIES["completion-rules"]!;
  assert.deepEqual(rules.formFields, ["programmeId", "cohortId", "label", "closesEnrolment", "minAttendancePct", "active"]);
  assert.deepEqual(rules.writeStamp!({ userId: "u1", op: "create" }), { createdByUserId: "u1" });
  assert.deepEqual(Object.keys(rules.writeStamp!({ userId: "u1", op: "update" })), ["updatedAt"]);
  const items = ADMIN_ENTITIES["completion-rule-items"]!;
  assert.deepEqual(items.formFields, ["ruleId", "programmeId", "phaseId", "assignmentId", "rttSessionId"]);
  assert.ok(!items.displayColumns.some((c) => c.key === "programmeId"), "the grid shows the rule, which names its programme");
});

test("only programme_admin and super_admin write either table, in the grid or a CSV; anyone else, and nobody, is sent away and nothing is written", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("cr-roles");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const keeper = await makeRule(c, w, `Kept ${t}`);
      const item = await makeItem(c, keeper, "phaseId", w.phase1);

      for (const [who, role] of [
        [w.teacherUser, "teacher"],
        [w.member, "member"],
        [await f.user("observer", "obs"), "observer"],
        [await f.user("mentor", "men"), "mentor"],
      ] as const) {
        as(who, role);
        const attempts: Array<[string, () => Promise<string | null>]> = [
          ["add a rule", () => redirectOf(create("completion-rules", { programmeId: w.programme, label: `No ${role} ${t}`, closesEnrolment: "true" }))],
          ["add a requirement", () => redirectOf(create("completion-rule-items", { ruleId: keeper, phaseId: w.phase2 }))],
          ["edit a rule", () => redirectOf(editRule(c, keeper, { label: `Edited ${t}` }))],
          ["edit a requirement", () => redirectOf(editItem(c, item, { phaseId: w.phase2 }))],
          ["delete a rule", () => deleteLocation("completion-rules", [keeper])],
          ["delete a requirement", () => deleteLocation("completion-rule-items", [item])],
          ["bulk-delete requirements", () => deleteLocation("completion-rule-items", [item], true)],
          ["import rules", () => redirectOf(importCsv("completion-rules", `programmeId,label,closesEnrolment\n${w.programme},CSV ${role} ${t},true`))],
          ["import requirements", () => redirectOf(importCsv("completion-rule-items", `ruleId,phaseId\n${keeper},${w.phase2}`))],
        ];
        for (const [what, run] of attempts) assert.equal(await run(), "/forbidden", `${role} must not ${what}`);
      }
      // Nobody signed in is sent to sign in.
      signIn(null);
      assert.equal(await redirectOf(create("completion-rules", { programmeId: w.programme, label: `Anon ${t}`, closesEnrolment: "true" })), "/login");
      assert.equal(await deleteLocation("completion-rules", [keeper]), "/login");

      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rules WHERE programme_id = $1`, [w.programme]), 1, "only the kept rule");
      assert.deepEqual((await ruleRow(c, keeper))!.label, `Kept ${t}`);
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [keeper]), 1, "its requirement stands");

      // Both admin roles write.
      as(w.sadmin, "super_admin");
      const bySuper = await create("completion-rules", { programmeId: w.programme, label: `Super ${t}`, closesEnrolment: "false" });
      assert.equal(bySuper.ok, true, JSON.stringify(bySuper));
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// ── Rules ────────────────────────────────────────────────────────────────────

test("a rule is added from the grid: 80 by default, off, by its maker and audited in the write; the cohort, percentage, name and RTT are judged in words", { skip }, async () => {
  const dbError = (loadMessages("en").adminData as unknown as { dbError: Record<string, string> }).dbError;
  await withClient(async (c) => {
    const t = tag("cr-rule");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");

      const id = await makeRule(c, w, `Completion ${t}`);
      const stored = (await ruleRow(c, id))!;
      assert.deepEqual(
        [stored.min_attendance_pct, stored.active, stored.cohort_id, stored.closes_enrolment, stored.created_by_user_id],
        [80, false, null, true, w.admin],
        "the default 80, off, every cohort, and the server's maker",
      );
      const log = await auditOf(c, "completion-rules", id);
      assert.deepEqual(log.map((a) => [a.action, a.user_id]), [["admin.row.create", w.admin]], "audited in the write");

      // A rule for one cohort, and one with attendance not a requirement.
      const forCohort = await makeRule(c, w, `Cohort ${t}`, { cohortId: w.cohort, minAttendancePct: "0", closesEnrolment: "false" });
      assert.deepEqual([(await ruleRow(c, forCohort))!.cohort_id, (await ruleRow(c, forCohort))!.min_attendance_pct], [w.cohort, 0]);

      // Refusals: each in words on its field, and nothing is written.
      const before = await count(c, `SELECT count(*)::int AS n FROM completion_rules WHERE programme_id = ANY($1::uuid[])`, [[w.programme, w.other]]);
      const refusals: Array<[string, Record<string, string>, string, RegExp | string]> = [
        ["a cohort of another programme", { programmeId: w.programme, cohortId: w.foreignCohort, label: `Bad cohort ${t}`, closesEnrolment: "true" }, "cohortId", /belongs to/],
        ["a percentage over 100", { programmeId: w.programme, label: `Over ${t}`, closesEnrolment: "true", minAttendancePct: "101" }, "minAttendancePct", /.+/],
        ["no choice on closing", { programmeId: w.programme, label: `Choose ${t}` }, "closesEnrolment", /.+/],
        ["a rule that is created on", { programmeId: w.programme, label: `On ${t}`, closesEnrolment: "true", active: "true" }, "active", msg("en", "validation.completionRuleNoItems")],
        ["an RTT rule that closes enrolments", { programmeId: RTT, label: `RTT ${t}`, closesEnrolment: "true" }, "closesEnrolment", dbError.completionRttCycle!],
      ];
      for (const [what, values, field, expected] of refusals) {
        const refused = await create("completion-rules", values);
        assert.equal(refused.ok, false, `${what}: ${JSON.stringify(refused)}`);
        const said = refused.fieldErrors?.[field] ?? "";
        assert.ok(typeof expected === "string" ? said === expected : expected.test(said), `${what}: ${JSON.stringify(refused)}`);
        assert.doesNotMatch(JSON.stringify(refused), NO_NAMES, `${what}: no constraint name`);
      }
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rules WHERE programme_id = ANY($1::uuid[])`, [[w.programme, w.other]]), before, "refusals added nothing");
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rules WHERE programme_id = $1 AND label = $2`, [RTT, `RTT ${t}`]), 0, "no RTT rule that closes");

      // The same name twice in one programme is the database's rule, said in words; in another programme it is free.
      const twice = await create("completion-rules", { programmeId: w.programme, label: `Completion ${t}`, closesEnrolment: "true" });
      assert.equal(twice.ok, false);
      assert.equal(twice.error, dbError.completionRuleLabel, JSON.stringify(twice));
      assert.doesNotMatch(JSON.stringify(twice), NO_NAMES);
      assert.equal((await create("completion-rules", { programmeId: w.other, label: `Completion ${t}`, closesEnrolment: "true" })).ok, true, "another programme's");

      // RTT may have a cycle rule (it records a cycle and the enrolment stays open); it is off, and removed again.
      const cycle = await create("completion-rules", { programmeId: RTT, label: `Cycle ${t}`, closesEnrolment: "false" });
      assert.equal(cycle.ok, true, JSON.stringify(cycle));
      assert.equal((await ruleRow(c, await ruleId(c, RTT, `Cycle ${t}`)))!.active, false);

      // Its programme and cohort are what a CSV and the pickers name: the rule is listed with its programme.
      const html = decodeEntities(await gridHtml("completion-rules", { "filter[programmeId]": w.programme }));
      assert.ok(html.includes(`Completion ${t}`) && html.includes(`Tracking ${t}`), "the grid lists the rule under its programme");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// ── Requirements ─────────────────────────────────────────────────────────────

test("a requirement is one phase, task or session; its programme is its rule's on every write (L-10); the rule's programme is fixed while it lists them", { skip }, async () => {
  const dbError = (loadMessages("en").adminData as unknown as { dbError: Record<string, string> }).dbError;
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-item");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const whole = await makeRule(c, w, `Whole ${t}`);
      const c1 = await makeRule(c, w, `Cohort 1 ${t}`, { cohortId: w.cohort });

      // Each kind is added; the programme is the rule's, audited in the write.
      const phaseItem = await makeItem(c, whole, "phaseId", w.phase1);
      const taskItem = await makeItem(c, whole, "assignmentId", w.taskAll);
      const sessionItem = await makeItem(c, whole, "rttSessionId", w.sessionC1);
      for (const id of [phaseItem, taskItem, sessionItem]) {
        assert.equal((await c.query(`SELECT programme_id FROM completion_rule_items WHERE id = $1`, [id])).rows[0].programme_id, w.programme);
        assert.deepEqual((await auditOf(c, "completion-rule-items", id)).map((a) => [a.action, a.user_id]), [["admin.row.create", w.admin]]);
      }

      // L-10: a programme the row carries, right or wrong, is replaced by the rule's.
      const wrongOnPurpose = await create("completion-rule-items", { ruleId: whole, programmeId: w.other, phaseId: w.phase2 });
      assert.equal(wrongOnPurpose.ok, true, JSON.stringify(wrongOnPurpose));
      const moved = (await c.query(`SELECT id, programme_id FROM completion_rule_items WHERE rule_id = $1 AND phase_id = $2`, [whole, w.phase2])).rows[0];
      assert.equal(moved.programme_id, w.programme, "the rule's programme, not the posted one");
      const edited = await editItem(c, moved.id, { programmeId: w.other });
      assert.equal(edited.ok, true, JSON.stringify(edited));
      assert.equal((await c.query(`SELECT programme_id FROM completion_rule_items WHERE id = $1`, [moved.id])).rows[0].programme_id, w.programme, "and on an edit");

      // Exactly one kind, said on the form.
      for (const [what, values] of [
        ["none", {}],
        ["two", { phaseId: w.phase2, assignmentId: w.taskC1 }],
        ["three", { phaseId: w.phase2, assignmentId: w.taskC1, rttSessionId: w.sessionC2 }],
      ] as const) {
        const refused = await create("completion-rule-items", { ruleId: c1, ...values });
        assert.equal(refused.ok, false, what);
        assert.equal(refused.fieldErrors?.phaseId, validation.completionItemOneKind, `${what}: ${JSON.stringify(refused)}`);
      }
      // Changing an item to two kinds is refused the same way.
      assert.equal((await editItem(c, taskItem, { phaseId: w.phase2 })).fieldErrors?.phaseId, validation.completionItemOneKind);

      // A phase, task or session of another programme: the key that ties it, in words.
      for (const [what, values] of [
        ["phase", { phaseId: w.otherPhase }],
        ["task", { assignmentId: w.otherTask }],
        ["session", { rttSessionId: w.otherSession }],
      ] as const) {
        const refused = await create("completion-rule-items", { ruleId: whole, ...values });
        assert.equal(refused.ok, false, what);
        assert.equal(refused.error, dbError.completionItemLink, `${what}: ${JSON.stringify(refused)}`);
        assert.doesNotMatch(JSON.stringify(refused), NO_NAMES, what);
      }

      // The same requirement twice.
      const twice = await create("completion-rule-items", { ruleId: whole, phaseId: w.phase1 });
      assert.equal(twice.error, dbError.completionItemTwice, JSON.stringify(twice));
      const twiceTask = await create("completion-rule-items", { ruleId: whole, assignmentId: w.taskAll });
      assert.equal(twiceTask.error, dbError.completionItemTwice);
      const twiceSession = await create("completion-rule-items", { ruleId: whole, rttSessionId: w.sessionC1 });
      assert.equal(twiceSession.error, dbError.completionItemTwice);

      // A rule for one cohort takes tasks and sessions of that cohort, or of every cohort.
      assert.equal((await create("completion-rule-items", { ruleId: c1, assignmentId: w.taskC1 })).ok, true, "its cohort's task");
      assert.equal((await create("completion-rule-items", { ruleId: c1, assignmentId: w.taskAll })).ok, true, "a task of every cohort");
      assert.equal((await create("completion-rule-items", { ruleId: c1, rttSessionId: w.sessionC1 })).ok, true, "its cohort's session");
      for (const [field, id] of [["assignmentId", w.taskC2], ["rttSessionId", w.sessionC2]] as const) {
        const refused = await create("completion-rule-items", { ruleId: c1, [field]: id });
        assert.equal(refused.fieldErrors?.[field], validation.completionItemCohort, `${field}: ${JSON.stringify(refused)}`);
      }
      // A rule for every cohort takes any cohort's.
      assert.equal((await create("completion-rule-items", { ruleId: whole, assignmentId: w.taskC2 })).ok, true);

      // The other side: a rule is not given a cohort that a task or session it already lists is not for (the
      // completion SQL would leave that one out, and complete people without it), and the check is made again
      // when it is turned on, since a task may have been given a cohort since. Nothing changes.
      const toC2 = await editRule(c, c1, { cohortId: w.otherCohort });
      assert.equal(toC2.fieldErrors?.cohortId, validation.completionItemCohort, `its cohort's task and session: ${JSON.stringify(toC2)}`);
      assert.equal((await ruleRow(c, c1))!.cohort_id, w.cohort, "the rule keeps its cohort");
      const narrowed = await editRule(c, whole, { cohortId: w.cohort });
      assert.equal(narrowed.fieldErrors?.cohortId, validation.completionItemCohort, `every cohort to one: ${JSON.stringify(narrowed)}`);
      assert.equal((await ruleRow(c, whole))!.cohort_id, null);
      const movable = await makeRule(c, w, `Movable ${t}`, { cohortId: w.cohort, minAttendancePct: "0" });
      await makeItem(c, movable, "assignmentId", w.taskAll);
      assert.equal((await editRule(c, movable, { cohortId: w.otherCohort })).ok, true, "a task of every cohort moves with it");
      await c.query(`UPDATE assignments SET cohort_id = $2 WHERE id = $1`, [w.taskAll, w.cohort]);
      try {
        // Turning on is judged again by the guard, in the write's transaction, so the form says it as its error.
        const stranded = await editRule(c, movable, { active: "true" });
        assert.equal(stranded.error, validation.completionItemCohort, `turned on: ${JSON.stringify(stranded)}`);
        assert.equal((await ruleRow(c, movable))!.active, false);
      } finally {
        await c.query(`UPDATE assignments SET cohort_id = NULL WHERE id = $1`, [w.taskAll]);
      }
      assert.equal((await editRule(c, movable, { active: "true" })).ok, true, "and with the task for every cohort again, it goes on");
      assert.equal((await editRule(c, movable, { active: "false" })).ok, true);

      // A missing rule is a field error, not a crash.
      const nobody = await create("completion-rule-items", { ruleId: "00000000-0000-4000-8000-0000000000ff", phaseId: w.phase1 });
      assert.equal(nobody.fieldErrors?.ruleId, dbError.missingRef, JSON.stringify(nobody));

      // No phase on an RTT rule: RTT keeps its phase on the teacher.
      as(w.sadmin, "super_admin");
      assert.equal((await create("completion-rules", { programmeId: RTT, label: `Cycle ${t}`, closesEnrolment: "false" })).ok, true);
      const cycle = await ruleId(c, RTT, `Cycle ${t}`);
      const rttPhase = await create("completion-rule-items", { ruleId: cycle, phaseId: w.phase1 });
      assert.equal(rttPhase.fieldErrors?.phaseId, validation.completionItemRttPhase, JSON.stringify(rttPhase));
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [cycle]), 0);

      // L-10, whatever was posted: no requirement of these rules is in another programme than its rule.
      assert.equal(
        await count(
          c,
          `SELECT count(*)::int AS n FROM completion_rule_items i JOIN completion_rules r ON r.id = i.rule_id WHERE i.programme_id <> r.programme_id AND r.programme_id = ANY($1::uuid[])`,
          [[w.programme, w.other]],
        ),
        0,
      );

      // The other side of that key: a rule's programme is not changed while it lists requirements. The key that
      // ties them says so, in words (completion_rule_items_rule_fk, db-errors.ts); nothing changes.
      as(w.admin, "programme_admin");
      const move = await editRule(c, whole, { programmeId: w.other });
      assert.equal(move.ok, false, JSON.stringify(move));
      assert.equal(move.error, dbError.completionItemLink, JSON.stringify(move));
      assert.doesNotMatch(JSON.stringify(move), NO_NAMES);
      assert.equal((await ruleRow(c, whole))!.programme_id, w.programme, "and the rule stays where it was");
      // With no requirement left, it moves.
      const empty = await makeRule(c, w, `Empty ${t}`);
      assert.equal((await editRule(c, empty, { programmeId: w.other })).ok, true, "a rule with none is moved");
      assert.equal((await ruleRow(c, empty))!.programme_id, w.other);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// ── Turning a rule on, overlap and the lock ──────────────────────────────────

test("a rule is turned on with a requirement and attendance for its sessions; two ON rules that close enrolments do not overlap; a cycle rule may", { skip }, async () => {
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-on");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const on = async (id: string, change: Record<string, string> = {}) => editRule(c, id, { active: "true", ...change });
      const isOn = async (id: string) => (await ruleRow(c, id))!.active as boolean;

      // Nothing to meet: refused. A session with attendance 0: refused. Each is judged by the guard, in the write's
      // transaction (what the rule lists may have changed since a CSV first read it), so the form says it as its error.
      const bare = await makeRule(c, w, `Bare ${t}`, { minAttendancePct: "0" });
      const nothing = await on(bare);
      assert.equal(nothing.error, validation.completionRuleNoItems, JSON.stringify(nothing));
      assert.equal(await isOn(bare), false);
      await makeItem(c, bare, "rttSessionId", w.sessionC1);
      const noAttendance = await on(bare);
      assert.equal(noAttendance.error, validation.completionRuleSessionsNeedAttendance, JSON.stringify(noAttendance));
      assert.equal(await isOn(bare), false);
      // With attendance above 0 it is turned on, audited in the write as an update of the switch.
      const turned = await on(bare, { minAttendancePct: "80" });
      assert.equal(turned.ok, true, JSON.stringify(turned));
      assert.equal(await isOn(bare), true);
      const log = await auditOf(c, "completion-rules", bare);
      // (The refusals above are logged as failures, outside the write; the change itself is written once.)
      assert.deepEqual(log.filter((a) => !a.action.endsWith(".failed")).map((a) => a.action), ["admin.row.create", "admin.row.update"]);
      assert.deepEqual((log.find((a) => a.action === "admin.row.update")!.metadata.changes as Record<string, unknown>).active, { from: false, to: true });

      // Overlap: `Bare` closes and covers every cohort, so another closing rule cannot be turned on beside it,
      // for every cohort or for one. The refusal names the rule in the way. It is the guard's, judged inside the
      // write's transaction (before the field rules), so the form says it as its error.
      const everyCohort = await makeRule(c, w, `Second ${t}`, { minAttendancePct: "0" });
      await makeItem(c, everyCohort, "phaseId", w.phase1);
      const clash = await on(everyCohort);
      assert.equal(clash.ok, false, JSON.stringify(clash));
      assert.equal(clash.error, validation.completionRuleOverlap!.replace("{rule}", `Bare ${t}`), JSON.stringify(clash));
      assert.equal(await isOn(everyCohort), false);
      const oneCohort = await makeRule(c, w, `Third ${t}`, { cohortId: w.cohort, minAttendancePct: "0" });
      await makeItem(c, oneCohort, "phaseId", w.phase1);
      assert.equal((await on(oneCohort)).error, validation.completionRuleOverlap!.replace("{rule}", `Bare ${t}`));
      // A cycle rule (it closes nothing) is no clash.
      const cycle = await makeRule(c, w, `Cycle ${t}`, { closesEnrolment: "false", minAttendancePct: "0" });
      await makeItem(c, cycle, "phaseId", w.phase2);
      assert.equal((await on(cycle)).ok, true, "a cycle rule beside a closing one");

      // `Bare` off: the rule for one cohort goes on, and the one for every cohort now clashes with it.
      assert.equal((await editRule(c, bare, { active: "false" })).ok, true, "turned off");
      assert.equal((await on(oneCohort)).ok, true, "one cohort, nothing else on");
      assert.equal((await on(everyCohort)).error, validation.completionRuleOverlap!.replace("{rule}", `Third ${t}`));
      // Another cohort's rule sits beside it; a rule is no clash with itself.
      const otherCohort = await makeRule(c, w, `Fourth ${t}`, { cohortId: w.otherCohort, minAttendancePct: "0" });
      await makeItem(c, otherCohort, "phaseId", w.phase1);
      assert.equal((await on(otherCohort)).ok, true, "two cohorts' rules side by side");
      assert.equal((await editRule(c, oneCohort, { active: "false" })).ok, true);
      assert.equal((await on(oneCohort)).ok, true, "turned off and on again");
      assert.deepEqual([await isOn(oneCohort), await isOn(otherCohort), await isOn(everyCohort), await isOn(bare)], [true, true, false, false]);

      // Two overlapping rules turned on at the same moment: the second waits for the first and sees it, so one goes on.
      for (const id of [oneCohort, otherCohort]) assert.equal((await editRule(c, id, { active: "false" })).ok, true);
      const [a, b] = await Promise.all([on(everyCohort), on(bare)]);
      assert.deepEqual([a.ok === true, b.ok === true].sort(), [false, true], `exactly one: ${JSON.stringify([a, b])}`);
      const refused = a.ok ? b : a;
      assert.equal(refused.error, validation.completionRuleOverlap!.replace("{rule}", a.ok ? `Second ${t}` : `Bare ${t}`));
      assert.equal((await isOn(everyCohort)) !== (await isOn(bare)), true, "and exactly one is on");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("one CSV that turns on two overlapping closing rules turns on one: each line is judged when it is written, after the lines before it", { skip }, async () => {
  const { importCsv } = await csv();
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-csv-on");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const every = await makeRule(c, w, `Every ${t}`, { minAttendancePct: "0" });
      const one = await makeRule(c, w, `One ${t}`, { cohortId: w.cohort, minAttendancePct: "0" });
      for (const id of [every, one]) await makeItem(c, id, "phaseId", w.phase1);

      // The file's first reading finds neither on, so both lines pass it; the second is refused as it is written.
      const both = await importCsv("completion-rules", ["id,active", `${every},true`, `${one},true`].join("\n"));
      assert.equal(both.updated, 1, JSON.stringify(both));
      assert.deepEqual(both.errors.map((e) => e.row), [3], JSON.stringify(both));
      assert.ok(both.errors[0]!.message.includes(validation.completionRuleOverlap!.replace("{rule}", `Every ${t}`)), both.errors[0]!.message);
      assert.doesNotMatch(both.errors[0]!.message, NO_NAMES);
      assert.deepEqual([(await ruleRow(c, every))!.active, (await ruleRow(c, one))!.active], [true, false], "exactly one is on");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("a rule that asks for attendance lists a session to be turned on (with none it is never met), in the grid and a CSV; while on, its session stays", { skip }, async () => {
  const { importCsv } = await csv();
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-nosess");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      // The default 80, and a phase only.
      const rule = await makeRule(c, w, `Phases ${t}`);
      await makeItem(c, rule, "phaseId", w.phase1);
      const isOn = async () => (await ruleRow(c, rule))!.active as boolean;

      const refused = await editRule(c, rule, { active: "true", label: `Renamed ${t}` });
      assert.equal(refused.error, validation.completionRuleNoSessions, JSON.stringify(refused));
      // A refused turn-on keeps what she typed, so the form does not fall back to the stored row.
      assert.equal(refused.fields?.label, `Renamed ${t}`);
      assert.equal(refused.fields?.active, "true");
      assert.equal(await isOn(), false);
      const viaCsv = await importCsv("completion-rules", ["id,active", `${rule},true`].join("\n"));
      assert.equal(viaCsv.updated, 0, JSON.stringify(viaCsv));
      assert.ok(viaCsv.errors[0]?.message.includes(validation.completionRuleNoSessions!), JSON.stringify(viaCsv));
      assert.equal(await isOn(), false);

      // Attendance 0: the phase is the whole rule, and it goes on.
      assert.equal((await editRule(c, rule, { active: "true", minAttendancePct: "0" })).ok, true, "attendance 0");
      assert.equal((await editRule(c, rule, { active: "false" })).ok, true);
      // A cancelled session is none to attend (the completion SQL leaves it out): listed alone, 80 is refused the
      // same way, and 0 is still a listed session with no attendance.
      assert.equal((await editSession(c, w.sessionC2, { status: "cancelled", cancelReason: `Snow ${t}` })).ok, true, "cancelled");
      await makeItem(c, rule, "rttSessionId", w.sessionC2);
      const cancelledOnly = await editRule(c, rule, { active: "true", minAttendancePct: "80" });
      assert.equal(cancelledOnly.error, validation.completionRuleNoSessions, `a cancelled session only: ${JSON.stringify(cancelledOnly)}`);
      assert.equal((await editRule(c, rule, { active: "true" })).error, validation.completionRuleSessionsNeedAttendance, "a cancelled session at 0");
      assert.equal(await isOn(), false);
      // With a session to attend, 80 goes on; and the session is not taken out of the rule while it is on.
      const session = await makeItem(c, rule, "rttSessionId", w.sessionC1);
      assert.equal((await editRule(c, rule, { active: "true", minAttendancePct: "80" })).ok, true, "a session listed");
      assert.equal((await deleted("completion-rule-items", [session]))?.get("error"), "locked");
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1 AND rtt_session_id = $2`, [rule, w.sessionC1]), 1, "its session stays");
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("a task or session an ON rule lists keeps its cohort, in the grid and a CSV (moved, the completion SQL would leave it out); off, it moves", { skip }, async () => {
  const { importCsv } = await csv();
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-move");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const rule = await makeRule(c, w, `Cohort 1 ${t}`, { cohortId: w.cohort, closesEnrolment: "false" });
      await makeItem(c, rule, "assignmentId", w.taskC1);
      await makeItem(c, rule, "rttSessionId", w.sessionC1);
      assert.equal((await editRule(c, rule, { active: "true" })).ok, true);
      const cohortOf = async (table: string, id: string) => (await c.query(`SELECT cohort_id FROM ${table} WHERE id = $1`, [id])).rows[0].cohort_id as string | null;

      for (const [entity, table, id, edit] of [
        ["assignments", "assignments", w.taskC1, editTask],
        ["rtt-sessions", "rtt_sessions", w.sessionC1, editSession],
      ] as const) {
        // Only the cohort is held: its title changes (and the fixture's session is given the type a CSV line needs).
        assert.equal((await edit(c, id, { title: `Renamed ${entity} ${t}` })).ok, true, `${entity}: another field`);
        // The guard's, judged in the write's transaction, so the form says it as its error.
        const grid = await edit(c, id, { cohortId: w.otherCohort });
        assert.equal(grid.error, validation.completionItemRuleActive, `${entity}, grid: ${JSON.stringify(grid)}`);
        assert.equal(await cohortOf(table, id), w.cohort, `${entity}, grid: unchanged`);
        const file = await importCsv(entity, ["id,cohortId", `${id},${w.otherCohort}`].join("\n"));
        assert.equal(file.updated, 0, `${entity}, CSV: ${JSON.stringify(file)}`);
        assert.ok(file.errors[0]?.message.includes(validation.completionItemRuleActive!), `${entity}, CSV: ${JSON.stringify(file)}`);
        assert.equal(await cohortOf(table, id), w.cohort, `${entity}, CSV: unchanged`);
      }

      // Off, both move (and the rule is then not turned on again for its cohort: completionItemCohort).
      assert.equal((await editRule(c, rule, { active: "false" })).ok, true);
      assert.equal((await editTask(c, w.taskC1, { cohortId: w.otherCohort })).ok, true, "the task, rule off");
      const moved = await importCsv("rtt-sessions", ["id,cohortId", `${w.sessionC1},${w.otherCohort}`].join("\n"));
      assert.equal(moved.updated, 1, `the session, rule off: ${JSON.stringify(moved)}`);
      assert.deepEqual([await cohortOf("assignments", w.taskC1), await cohortOf("rtt_sessions", w.sessionC1)], [w.otherCohort, w.otherCohort]);
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("a CSV line is judged again as it is written: a move after a rule listing it went on, and a rule turned on after what it lists moved, are refused", { skip }, async () => {
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-csv-race");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const cohortOf = async (table: string, id: string) => (await c.query(`SELECT cohort_id FROM ${table} WHERE id = $1`, [id])).rows[0].cohort_id as string | null;
      // The default 80, over its cohort's task and session (the fixture's session is given the type a CSV line needs).
      const rule = await makeRule(c, w, `Cohort 1 ${t}`, { cohortId: w.cohort, closesEnrolment: "false" });
      await makeItem(c, rule, "assignmentId", w.taskC1);
      await makeItem(c, rule, "rttSessionId", w.sessionC1);
      assert.equal((await editSession(c, w.sessionC1, {})).ok, true);

      // The file is read while the rule is off; another admin turns it on before the line is written.
      for (const [entity, table, id] of [
        ["assignments", "assignments", w.taskC1],
        ["rtt-sessions", "rtt_sessions", w.sessionC1],
      ] as const) {
        let turnedOn: State | undefined;
        const file = await importWithWriteBetween(entity, ["id,cohortId", `${id},${w.otherCohort}`].join("\n"), async () => {
          turnedOn = await editRule(c, rule, { active: "true" });
        });
        assert.equal(turnedOn?.ok, true, `${entity}: ${JSON.stringify(turnedOn)}`);
        assert.equal(file.updated, 0, `${entity}: ${JSON.stringify(file)}`);
        assert.ok(file.errors[0]?.message.includes(validation.completionItemRuleActive!), `${entity}: ${JSON.stringify(file)}`);
        assert.equal(await cohortOf(table, id), w.cohort, `${entity}: unchanged`);
        assert.equal((await editRule(c, rule, { active: "false" })).ok, true);
      }

      // The other order: the file turns a rule on, and another admin moves what it lists before the line is written.
      const taskRule = await makeRule(c, w, `Task ${t}`, { cohortId: w.cohort, closesEnrolment: "false", minAttendancePct: "0" });
      await makeItem(c, taskRule, "assignmentId", w.taskC1);
      const sessionRule = await makeRule(c, w, `Session ${t}`, { cohortId: w.cohort, closesEnrolment: "false" });
      await makeItem(c, sessionRule, "rttSessionId", w.sessionC1);
      for (const [what, id, move] of [
        ["task", taskRule, () => editTask(c, w.taskC1, { cohortId: w.otherCohort })],
        ["session", sessionRule, () => editSession(c, w.sessionC1, { cohortId: w.otherCohort })],
      ] as const) {
        let moved: State | undefined;
        const file = await importWithWriteBetween("completion-rules", ["id,active", `${id},true`].join("\n"), async () => {
          moved = await move();
        });
        assert.equal(moved?.ok, true, `${what}: ${JSON.stringify(moved)}`);
        assert.equal(file.updated, 0, `${what}: ${JSON.stringify(file)}`);
        assert.ok(file.errors[0]?.message.includes(validation.completionItemCohort!), `${what}: ${JSON.stringify(file)}`);
        assert.equal((await ruleRow(c, id))!.active, false, `${what}: the rule stays off`);
      }
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

test("a requirement removed while its rule is being turned on waits for the turn-on, and is then refused", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cr-item-race");
    const f = fixture(c, t);
    const other = await connect();
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const rule = await makeRule(c, w, `Turning ${t}`, { closesEnrolment: "false", minAttendancePct: "0" });
      await makeItem(c, rule, "phaseId", w.phase1);
      const item = await makeItem(c, rule, "phaseId", w.phase2);
      // Another admin's turn-on, holding the rule's row as the grid's edit does, not yet committed.
      await other.query("BEGIN");
      await other.query(`SELECT id FROM completion_rules WHERE id = $1 FOR UPDATE`, [rule]);
      await other.query(`UPDATE completion_rules SET active = true WHERE id = $1`, [rule]);
      const removing = deleted("completion-rule-items", [item]);
      // Committed once the delete waits for the rule's row (or has finished without waiting, the fault).
      await Promise.race([removing, waitingForRuleRow(c)]);
      await other.query("COMMIT");
      assert.equal((await removing)?.get("error"), "locked", "refused once the rule is on");
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [rule]), 2, "it lists what it was turned on with");
    } finally {
      await other.query("ROLLBACK").catch(() => undefined);
      await other.end().catch(() => undefined);
      signIn(null);
      await f.cleanup();
    }
  });
});

test("while a rule is on only its switch and name change, and its requirements and the rule stay; turned off, they change again", { skip }, async () => {
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  await withClient(async (c) => {
    const t = tag("cr-lock");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const rule = await makeRule(c, w, `Locked ${t}`, { minAttendancePct: "0" });
      const phaseItem = await makeItem(c, rule, "phaseId", w.phase1);
      const taskItem = await makeItem(c, rule, "assignmentId", w.taskAll);
      const spare = await makeRule(c, w, `Spare ${t}`, { closesEnrolment: "false", minAttendancePct: "0" });
      assert.equal((await editRule(c, rule, { active: "true" })).ok, true);

      // Its fields: each one refused in words, and nothing changes.
      const same = async () => JSON.stringify(await ruleRow(c, rule));
      const stored = await same();
      for (const [what, change] of [
        ["the percentage", { minAttendancePct: "70" }],
        ["the cohort", { cohortId: w.cohort }],
        ["closing", { closesEnrolment: "false" }],
        ["the programme", { programmeId: w.other }],
        ["the percentage while turning it off", { minAttendancePct: "70", active: "false" }],
      ] as const) {
        const refused = await editRule(c, rule, change);
        assert.equal(refused.ok, false, what);
        assert.equal(refused.error, validation.completionRuleLocked, `${what}: ${JSON.stringify(refused)}`);
        assert.equal(await same(), stored, `${what}: unchanged`);
      }
      // Its name, and an edit that changes nothing, are allowed.
      assert.equal((await editRule(c, rule, { label: `Renamed ${t}` })).ok, true, "the name");
      assert.equal((await ruleRow(c, rule))!.label, `Renamed ${t}`);
      assert.equal((await ruleRow(c, rule))!.active, true, "still on");
      assert.equal((await editRule(c, rule, {})).ok, true, "a save with nothing changed");

      // Its requirements: added, moved, changed, deleted -- each refused in words.
      const addAnother = await create("completion-rule-items", { ruleId: rule, phaseId: w.phase2 });
      assert.equal(addAnother.fieldErrors?.ruleId, validation.completionItemRuleActive, JSON.stringify(addAnother));
      const change = await editItem(c, phaseItem, { phaseId: w.phase2 });
      assert.equal(change.error, validation.completionItemRuleActive, JSON.stringify(change));
      assert.equal((await c.query(`SELECT phase_id FROM completion_rule_items WHERE id = $1`, [phaseItem])).rows[0].phase_id, w.phase1);
      // One of another rule is not moved into it either (the rule it would join is on).
      const ownItem = await makeItem(c, spare, "phaseId", w.phase2);
      const moveIn = await editItem(c, ownItem, { ruleId: rule });
      assert.equal(moveIn.fieldErrors?.ruleId, validation.completionItemRuleActive, JSON.stringify(moveIn));
      assert.equal((await c.query(`SELECT rule_id FROM completion_rule_items WHERE id = $1`, [ownItem])).rows[0].rule_id, spare);
      const message = async (entity: string, row: string, bulk: boolean, locale: Locale) => {
        request.locale = locale;
        const where = await deleted(entity, [row], bulk);
        assert.equal(where?.get("error"), "locked", `${entity} ${bulk ? "bulk" : "one"}`);
        return banner(entity, where!);
      };
      for (const bulk of [false, true]) {
        assert.equal(await message("completion-rule-items", phaseItem, bulk, "en"), validation.completionItemRuleActive, `a requirement, ${bulk ? "bulk" : "one"}`);
        assert.equal(await message("completion-rules", rule, bulk, "en"), validation.completionRuleLocked, `the rule, ${bulk ? "bulk" : "one"}`);
      }
      request.locale = "en";
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [rule]), 2);
      assert.ok(await ruleRow(c, rule), "the rule stands");

      // Off, they change again. The rule goes off, with a new name, in one save.
      assert.equal((await editRule(c, rule, { active: "false", label: `Off ${t}` })).ok, true, "off and renamed");
      assert.equal((await editItem(c, phaseItem, { phaseId: w.phase2 })).ok, true, "a requirement changed");
      assert.equal((await editItem(c, taskItem, { ruleId: spare })).ok, true, "a requirement moved to a rule that is off");
      assert.equal((await editRule(c, rule, { minAttendancePct: "75", cohortId: w.cohort })).ok, true, "the fields");
      assert.deepEqual([(await ruleRow(c, rule))!.min_attendance_pct, (await ruleRow(c, rule))!.cohort_id], [75, w.cohort]);
      assert.equal(await deleted("completion-rule-items", [phaseItem]), null, "a requirement deleted");
      // Deleting the rule takes its requirements with it (audited as the rule's delete).
      await makeItem(c, rule, "assignmentId", w.taskC1);
      assert.equal(await deleted("completion-rules", [rule]), null, "the rule deleted");
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rules WHERE id = $1`, [rule]), 0);
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [rule]), 0, "and its requirements");
      assert.ok((await auditOf(c, "completion-rules", rule)).some((a) => a.action === "admin.row.delete"), "the delete is audited in the write");
    } finally {
      request.locale = "en";
      signIn(null);
      await f.cleanup();
    }
  });
});

// ── What the database keeps ──────────────────────────────────────────────────

test("a task or session a rule lists is not deleted, and a rule with a completion is kept: said in words, in English, Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cr-keep");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const rule = await makeRule(c, w, `Kept ${t}`);
      await makeItem(c, rule, "assignmentId", w.taskC1);
      await makeItem(c, rule, "rttSessionId", w.sessionC1);
      await makeItem(c, rule, "phaseId", w.phase1);

      for (const locale of LOCALES) {
        request.locale = locale;
        for (const bulk of [false, true]) {
          const how = `${locale}, ${bulk ? "bulk" : "one row"}`;
          for (const [entity, row, constraint] of [
            ["assignments", w.taskC1, "completion_rule_items_assignment_fk"],
            ["rtt-sessions", w.sessionC1, "completion_rule_items_session_fk"],
            ["phases", w.phase1, "completion_rule_items_phase_fk"],
          ] as const) {
            const refused = await deleted(entity, [row], bulk);
            assert.deepEqual(Object.fromEntries(refused ?? []), { error: "refused", constraint }, `${how}: ${entity}`);
            assert.equal(await banner(entity, refused!), msg(locale, "dbError.completionItemLink"), `${how}: ${entity}`);
          }
        }
        if (locale !== "en") assert.notEqual(msg(locale, "dbError.completionItemLink"), msg("en", "dbError.completionItemLink"), `${locale}: English leaked`);
      }
      request.locale = "en";
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM assignments WHERE id = $1`, [w.taskC1]), 1, "the task stands");
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM rtt_sessions WHERE id = $1`, [w.sessionC1]), 1, "the session stands");
      // Taken out of the rule, they delete.
      await c.query(`DELETE FROM completion_rule_items WHERE rule_id = $1 AND assignment_id = $2`, [rule, w.taskC1]);
      assert.equal(await deleted("assignments", [w.taskC1]), null, "a task no rule lists");

      // A rule that has recorded a completion is kept by the database, and the grid says it is still referenced.
      const person = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
      const enrolment = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, ascend_participant_id: person, status: "active" });
      f.defer(`DELETE FROM enrolment_completions WHERE enrolment_id = $1`, [enrolment]);
      await c.query(
        `INSERT INTO enrolment_completions (enrolment_id, programme_id, rule_id, method, closed_enrolment, reason, recorded_by_user_id) VALUES ($1, $2, $3, 'admin', false, 'by hand', $4)`,
        [enrolment, w.programme, rule, w.sadmin],
      );
      for (const bulk of [false, true]) {
        const refused = await deleted("completion-rules", [rule], bulk);
        assert.deepEqual(Object.fromEntries(refused ?? []), { error: "still_referenced", ref: "enrolment_completions" }, bulk ? "bulk" : "one row");
      }
      assert.ok(await ruleRow(c, rule), "the rule stands");
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [rule]), 2, "and its requirements (the delete rolled back)");
    } finally {
      request.locale = "en";
      signIn(null);
      await f.cleanup();
    }
  });
});

// ── CSV ──────────────────────────────────────────────────────────────────────

test("a CSV adds rules and requirements, naming programmes, cohorts, rules, phases, tasks and sessions; each line is judged by the grid's rules", { skip }, async () => {
  const { importCsv } = await csv();
  const validation = (loadMessages("en").adminData as unknown as { validation: Record<string, string> }).validation;
  const dbError = (loadMessages("en").adminData as unknown as { dbError: Record<string, string> }).dbError;
  await withClient(async (c) => {
    const t = tag("cr-csv");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const programmeCode = (await c.query(`SELECT code FROM programmes WHERE id = $1`, [w.programme])).rows[0].code as string;
      const cohortName = `${programmeCode} · C1`;

      // Rules: the programme by its name or code, the cohort by its code, no percentage column (the default), and an
      // RTT line that closes enrolments.
      const rules = await importCsv(
        "completion-rules",
        [
          "programmeId,cohortId,label,closesEnrolment",
          `Tracking ${t},,All ${t},true`,
          `${programmeCode},${cohortName},One cohort ${t},false`,
          `${RTT},,RTT ${t},true`,
        ].join("\n"),
      );
      assert.equal(rules.inserted, 2, JSON.stringify(rules));
      assert.equal(rules.errors.length, 1, JSON.stringify(rules));
      assert.equal(rules.errors[0]!.row, 4, "the RTT line, by its spreadsheet line");
      assert.ok(rules.errors[0]!.message.includes(dbError.completionRttCycle!), rules.errors[0]!.message);
      assert.doesNotMatch(rules.errors[0]!.message, NO_NAMES);
      const all = await ruleId(c, w.programme, `All ${t}`);
      const one = await ruleId(c, w.programme, `One cohort ${t}`);
      assert.deepEqual([(await ruleRow(c, all))!.min_attendance_pct, (await ruleRow(c, all))!.active, (await ruleRow(c, all))!.created_by_user_id], [80, false, w.admin], "the default, off, and the maker");
      assert.equal((await ruleRow(c, one))!.cohort_id, w.cohort, "the cohort named by its code");
      assert.equal((await ruleRow(c, one))!.closes_enrolment, false);
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rules WHERE label = $1`, [`RTT ${t}`]), 0, "no RTT rule that closes");
      assert.ok((await auditOf(c, "completion-rules", all)).some((a) => a.action === "admin.row.create"), "each record audited in the write");

      // A line that turns a rule on is judged as the grid judges it: this one has no requirement yet.
      const turnOn = await importCsv("completion-rules", ["id,active", `${all},true`].join("\n"));
      assert.equal(turnOn.updated, 0, JSON.stringify(turnOn));
      assert.ok(turnOn.errors[0]!.message.includes(validation.completionRuleNoItems!), JSON.stringify(turnOn));

      // Requirements: the rule by "programme · name", the phase by its label, the task and session by title; the programme is
      // the rule's. S2 is the other cohort's session, which a rule for every cohort takes.
      const phaseLabel = (await c.query(`SELECT label FROM phases WHERE id = $1`, [w.phase1])).rows[0].label as string;
      const items = await importCsv(
        "completion-rule-items",
        [
          "ruleId,phaseId,assignmentId,rttSessionId",
          `Tracking ${t} · All ${t},${phaseLabel},,`,
          `Tracking ${t} · All ${t},,Plan ${t},`,
          `Tracking ${t} · All ${t},,,S2 ${t}`,
          `Tracking ${t} · All ${t},${phaseLabel},Plan ${t},`,
          `Tracking ${t} · All ${t},${phaseLabel},,`,
          `Tracking ${t} · One cohort ${t},,Reflection C2 ${t},`,
          `Tracking ${t} · One cohort ${t},,Reflection C1 ${t},`,
          `Tracking ${t} · Nobody ${t},${phaseLabel},,`,
        ].join("\n"),
      );
      const byLine = Object.fromEntries(items.errors.map((e) => [e.row, e.message]));
      assert.equal(items.inserted, 4, JSON.stringify(items));
      assert.deepEqual(Object.keys(byLine).map(Number).sort(), [5, 6, 7, 9], JSON.stringify(items.errors));
      assert.ok(byLine[5]!.includes(validation.completionItemOneKind!), byLine[5]);
      assert.ok(byLine[6]!.includes(dbError.completionItemTwice!), byLine[6]);
      assert.ok(byLine[7]!.includes(validation.completionItemCohort!), byLine[7]);
      assert.doesNotMatch(Object.values(byLine).join(" "), NO_NAMES);
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1`, [all]), 3);
      assert.equal(await count(c, `SELECT count(*)::int AS n FROM completion_rule_items WHERE rule_id = $1 AND programme_id = $2`, [all, w.programme]), 3, "the rule's programme on each");
      const item = (await c.query(`SELECT id FROM completion_rule_items WHERE rule_id = $1 AND phase_id = $2`, [all, w.phase1])).rows[0].id as string;
      assert.deepEqual((await auditOf(c, "completion-rule-items", item)).map((a) => [a.action, a.user_id]), [["admin.row.create", w.admin]]);

      // A rule that is on changes only its name and switch (the grid's lock), and takes no requirement.
      assert.equal((await editRule(c, all, { active: "true" })).ok, true, "turned on in the grid");
      const locked = await importCsv("completion-rules", ["id,minAttendancePct", `${all},50`].join("\n"));
      assert.equal(locked.updated, 0, JSON.stringify(locked));
      assert.ok(locked.errors[0]!.message.includes(validation.completionRuleLocked!), JSON.stringify(locked));
      const renamed = await importCsv("completion-rules", ["id,label", `${all},Renamed ${t}`].join("\n"));
      assert.equal(renamed.updated, 1, JSON.stringify(renamed));
      assert.equal((await ruleRow(c, all))!.label, `Renamed ${t}`);
      assert.equal((await ruleRow(c, all))!.min_attendance_pct, 80);
      const onItems = await importCsv("completion-rule-items", ["ruleId,phaseId", `${all},${w.phase2}`].join("\n"));
      assert.equal(onItems.inserted, 0, JSON.stringify(onItems));
      assert.ok(onItems.errors[0]!.message.includes(validation.completionItemRuleActive!), JSON.stringify(onItems));
      const touch = await importCsv("completion-rule-items", ["id,phaseId", `${item},${w.phase2}`].join("\n"));
      assert.equal(touch.updated, 0, JSON.stringify(touch));
      assert.ok(touch.errors[0]!.message.includes(validation.completionItemRuleActive!), JSON.stringify(touch));
      assert.equal((await c.query(`SELECT phase_id FROM completion_rule_items WHERE id = $1`, [item])).rows[0].phase_id, w.phase1, "unchanged");
      // L-10 holds for the lines too.
      assert.equal(
        await count(c, `SELECT count(*)::int AS n FROM completion_rule_items i JOIN completion_rules r ON r.id = i.rule_id WHERE i.programme_id <> r.programme_id AND r.programme_id = $1`, [w.programme]),
        0,
      );
    } finally {
      signIn(null);
      await f.cleanup();
    }
  });
});

// ── The words ────────────────────────────────────────────────────────────────

test("every refusal of the two tables is a sentence in English, Hindi and Bhoti, and the grids and pickers name their rows", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cr-words");
    const f = fixture(c, t);
    try {
      const w = await scene(f, t);
      as(w.admin, "programme_admin");
      const taken = await makeRule(c, w, `Taken ${t}`, { minAttendancePct: "0" });
      await makeItem(c, taken, "phaseId", w.phase1);
      assert.equal((await editRule(c, taken, { active: "true" })).ok, true);
      const draft = await makeRule(c, w, `Draft ${t}`, { minAttendancePct: "0" });
      const bare = await makeRule(c, w, `Bare ${t}`, { minAttendancePct: "0", closesEnrolment: "false" });
      const cohortRule = await makeRule(c, w, `Cohort ${t}`, { cohortId: w.cohort, closesEnrolment: "false" });
      // The default 80 and a phase only (a cycle rule, so `Taken` is no overlap).
      const asks = await makeRule(c, w, `Asks ${t}`, { closesEnrolment: "false" });
      await makeItem(c, asks, "phaseId", w.phase1);
      assert.equal((await create("completion-rules", { programmeId: RTT, label: `Cycle ${t}`, closesEnrolment: "false" })).ok, true);
      const cycle = await ruleId(c, RTT, `Cycle ${t}`);
      const listed = await makeItem(c, draft, "phaseId", w.phase1);

      for (const locale of LOCALES) {
        request.locale = locale;
        const said = (state: State, field?: string) => (field ? state.fieldErrors?.[field] : state.error);
        const cases: Array<[string, string, string | undefined, () => Promise<State>]> = [
          ["completionRttCycle", "dbError", "closesEnrolment", () => create("completion-rules", { programmeId: RTT, label: `RTT ${t}`, closesEnrolment: "true" })],
          ["completionRuleNoItems", "validation", undefined, () => editRule(c, bare, { active: "true" })],
          ["completionRuleNoSessions", "validation", undefined, () => editRule(c, asks, { active: "true" })],
          ["completionRuleLocked", "validation", undefined, () => editRule(c, taken, { minAttendancePct: "50" })],
          ["completionItemRuleActive", "validation", "ruleId", () => editItem(c, listed, { ruleId: taken })],
          ["completionItemOneKind", "validation", "phaseId", () => create("completion-rule-items", { ruleId: draft })],
          ["completionItemCohort", "validation", "assignmentId", () => create("completion-rule-items", { ruleId: cohortRule, assignmentId: w.taskC2 })],
          ["completionItemRttPhase", "validation", "phaseId", () => create("completion-rule-items", { ruleId: cycle, phaseId: w.phase2 })],
          ["completionItemTwice", "dbError", undefined, () => create("completion-rule-items", { ruleId: draft, phaseId: w.phase1 })],
          ["completionItemLink", "dbError", undefined, () => create("completion-rule-items", { ruleId: draft, phaseId: w.otherPhase })],
          ["completionRuleLabel", "dbError", undefined, () => create("completion-rules", { programmeId: w.programme, label: `Taken ${t}`, closesEnrolment: "true" })],
        ];
        for (const [key, space, field, run] of cases) {
          const state = await run();
          assert.equal(state.ok, false, `${locale}: ${key}`);
          assert.equal(said(state, field), msg(locale, `${space}.${key}`), `${locale}: ${key}: ${JSON.stringify(state)}`);
          if (locale !== "en") assert.notEqual(msg(locale, `${space}.${key}`), msg("en", `${space}.${key}`), `${locale}: ${key}: English leaked`);
        }
        // The overlap sentence carries the other rule's name.
        const second = await makeRule(c, w, `Second ${locale} ${t}`, { minAttendancePct: "0" });
        await makeItem(c, second, "phaseId", w.phase2);
        const clash = await editRule(c, second, { active: "true" });
        assert.equal(clash.error, msg(locale, "validation.completionRuleOverlap").replace("{rule}", `Taken ${t}`), `${locale}: overlap`);
        assert.ok(msg(locale, "validation.completionRuleOverlap").includes("{rule}"), `${locale}: the argument is kept`);
        await c.query(`DELETE FROM completion_rules WHERE id = $1`, [second]);

        // The grids render in the language, and name the rule with its programme and the task with its programme.
        const rulesHtml = decodeEntities(await gridHtml("completion-rules", { "filter[programmeId]": w.programme }));
        assert.ok(rulesHtml.includes(msg(locale, "entities.completion-rules.label")), `${locale}: the rules grid is titled`);
        assert.ok(rulesHtml.includes(`Taken ${t}`) && rulesHtml.includes(`Tracking ${t}`), `${locale}: the rule is listed under its programme`);
        const itemsHtml = decodeEntities(await gridHtml("completion-rule-items", { "filter[ruleId]": taken }));
        assert.ok(itemsHtml.includes(msg(locale, "entities.completion-rule-items.label")), `${locale}: the requirements grid is titled`);
        assert.ok(itemsHtml.includes(`Tracking ${t} · Taken ${t}`), `${locale}: a requirement names its rule with the programme`);
        assert.ok(itemsHtml.includes(`Plan ${t} · `), `${locale}: the task picker names the programme`);
      }
    } finally {
      request.locale = "en";
      signIn(null);
      await f.cleanup();
    }
  });
});
