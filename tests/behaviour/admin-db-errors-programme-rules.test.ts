// Every rule migration 0051 gives the programme tables is said in the user's
// language, and no constraint name reaches the user (spec 172 PLAN 2.2, task
// DE; migration 0051_programme_rules).
//
// A write the database refuses must come back as the sentence of the rule it
// broke. admin/db-errors.ts maps each rule by CONSTRAINT NAME, so a misspelt or
// missing name silently shows the generic sentence. What this file holds it to:
//
//   - each constraint of PLAN 2.2 is RAISED in raw SQL (inside a transaction
//     that is rolled back, so nothing is left behind) and the error the driver
//     returns names the constraint the map expects;
//   - that error, through the real describeWriteError and the real bundles,
//     is the rule's own sentence in English, Hindi and Bhoti (not the
//     generic one, not the English one in another language) with no
//     constraint name in it;
//   - the foreign keys of a completion rule's requirements say the same
//     sentence on a wrong-programme insert, on deleting a listed phase, task or
//     session, and (the rule's own key) on moving a rule that lists requirements
//     to another programme (describeWriteError does; the grid's delete does not
//     call it yet and shows the generic "still referenced" sentence: actions.ts,
//     not this task's file);
//   - every check, composite key and partial or multi-column unique key that
//     0051 creates is mapped or is on the short list of rules only code
//     writes, so a new rule added without its sentence fails here.
//
// Executed: the real describeWriteError, the real bundles, the real catalog.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { closeAppDb } from "./_server-actions.js";
import { CONSTRAINT_MESSAGES, describeWriteError } from "../../apps/web/src/admin/db-errors.ts";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const MIGRATION = readFileSync(new URL("../../packages/db/src/migrations/0051_programme_rules.sql", import.meta.url), "utf8");

const msg = (locale: "en" | "hi" | "bo", key: string): string => {
  const v = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale).adminData);
  assert.equal(typeof v, "string", `${locale}: adminData.${key} is not a message`);
  return v as string;
};
const translate = (locale: "en" | "hi" | "bo") =>
  Object.assign(
    (key: string, values?: Record<string, unknown>) => {
      const m = msg(locale, key);
      return values ? m.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? "")) : m;
    },
    { has: () => true },
  );

/** The rule and the dbError key PLAN 2.2 gives it. */
const TABLE: ReadonlyArray<readonly [constraint: string, key: string]> = [
  ["programme_staff_reviews_check", "dbError.staffReviewsRole"],
  ["ascend_participants_designation_check", "dbError.participantDesignation"],
  ["completion_rules_rtt_cycle_check", "dbError.completionRttCycle"],
  ["completion_rules_programme_label_uq", "dbError.completionRuleLabel"],
  ["completion_rules_pct_check", "dbError.completionRulePct"],
  ["completion_rules_cohort_fk", "dbError.sessionCohort"],
  ["completion_rule_items_one_kind", "dbError.completionItemOneKind"],
  ["completion_rule_items_phase_uq", "dbError.completionItemTwice"],
  ["completion_rule_items_assignment_uq", "dbError.completionItemTwice"],
  ["completion_rule_items_session_uq", "dbError.completionItemTwice"],
  ["completion_rule_items_phase_fk", "dbError.completionItemLink"],
  ["completion_rule_items_assignment_fk", "dbError.completionItemLink"],
  ["completion_rule_items_session_fk", "dbError.completionItemLink"],
  ["completion_rule_items_rule_fk", "dbError.completionItemLink"],
  ["enrolment_completions_enrolment_fk", "dbError.enrolmentHasCompletion"],
];

/** Rules of 0051 no grid writes, so they have no sentence (PLAN 2.2). */
const CODE_ONLY = new Set([
  "enrolment_completions_method_check",
  "enrolment_completions_auto_check",
  "enrolment_completions_admin_reason_check",
  "enrolment_completions_lapse_check",
  "enrolment_completions_revoke_check",
  "enrolment_completions_rule_fk",
  "enrolment_completions_live_uq",
  // The key that makes the composite foreign keys possible: it cannot be broken.
  "completion_rules_id_programme_uq",
  // Written by the importer and the backfill, never typed into a grid.
  "programme_enrolments_source_check",
]);

type Pg = { constraint?: string; code?: string };

/** The error `sql` raises, undone: a savepoint inside the caller's transaction. */
async function raised(c: Client, sql: string, params: unknown[] = []): Promise<Pg> {
  await c.query("SAVEPOINT attempt");
  try {
    await c.query(sql, params);
  } catch (err) {
    await c.query("ROLLBACK TO SAVEPOINT attempt");
    return err as Pg;
  }
  await c.query("ROLLBACK TO SAVEPOINT attempt");
  assert.fail(`the statement was not refused: ${sql}`);
}

/** Rows the cases build on, made inside the open transaction. */
async function world(c: Client, t: string) {
  const one = async (sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0].id as string;
  const programme = await one(`INSERT INTO programmes (code, name, workflow) VALUES ($1, $2, 'tracking') RETURNING id`, [`T${t.slice(-22)}`, `Tracking ${t}`]);
  const other = await one(`INSERT INTO programmes (code, name, workflow) VALUES ($1, $2, 'tracking') RETURNING id`, [`U${t.slice(-22)}`, `Other ${t}`]);
  const cohort = await one(`INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'C1', $2) RETURNING id`, [programme, `C1 ${t}`]);
  const otherCohort = await one(`INSERT INTO cohorts (programme_id, code, label) VALUES ($1, 'C1', $2) RETURNING id`, [other, `O1 ${t}`]);
  const phase = (programmeId: string, n: number) => one(`INSERT INTO phases (programme_id, label, sequence) VALUES ($1, $2, $3) RETURNING id`, [programmeId, `P${n} ${randomUUID().slice(0, 8)}`, n]);
  const task = (programmeId: string, n: number) => one(`INSERT INTO assignments (programme_id, title) VALUES ($1, $2) RETURNING id`, [programmeId, `A${n} ${t}`]);
  const session = (programmeId: string, cohortId: string, n: number) =>
    one(`INSERT INTO rtt_sessions (programme_id, cohort_id, sequence, title) VALUES ($1, $2, $3, $4) RETURNING id`, [programmeId, cohortId, n, `S${n} ${t}`]);
  const rule = (label: string) => one(`INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, false) RETURNING id`, [programme, label]);
  const person = await one(`INSERT INTO ascend_participants (full_name, institution_kind) VALUES ($1, 'na') RETURNING id`, [`Dolma ${t}`]);
  const enrolment = await one(`INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3) RETURNING id`, [programme, cohort, person]);
  const login = randomUUID();
  await c.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, $3, 'member')`, [login, `staff.${t}@example.test`, `Staff ${t}`]);
  return { programme, other, cohort, otherCohort, phase, task, session, rule, enrolment, login };
}

test("every constraint PLAN 2.2 names is raised by the database and said in English, Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("dbe-rules");
    await c.query("BEGIN");
    try {
      const w = await world(c, t);
      const rule = await w.rule(`R1 ${t}`);
      const [phase, otherPhase] = [await w.phase(w.programme, 1), await w.phase(w.other, 1)];
      const [task, otherTask] = [await w.task(w.programme, 1), await w.task(w.other, 1)];
      const [session, otherSession] = [await w.session(w.programme, w.cohort, 1), await w.session(w.other, w.otherCohort, 1)];
      const item = (col: "phase_id" | "assignment_id" | "rtt_session_id", id: string, programme = w.programme) =>
        [`INSERT INTO completion_rule_items (rule_id, programme_id, ${col}) VALUES ($1, $2, $3)`, [rule, programme, id]] as const;
      for (const [col, id] of [["phase_id", phase], ["assignment_id", task], ["rtt_session_id", session]] as const) await c.query(...item(col, id));

      const cases: Record<string, readonly [string, unknown[]]> = {
        programme_staff_reviews_check: [`INSERT INTO programme_staff (user_id, programme_id, staff_role, reviews_submissions) VALUES ($1, $2, 'assistant_trainer', true)`, [w.login, w.programme]],
        ascend_participants_designation_check: [`INSERT INTO ascend_participants (full_name, institution_kind, designation) VALUES ('Tsering', 'na', ' Principal')`, []],
        completion_rules_rtt_cycle_check: [`INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, true)`, [RTT, `Cycle ${t}`]],
        completion_rules_programme_label_uq: [`INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, false)`, [w.programme, `R1 ${t}`]],
        completion_rules_pct_check: [`INSERT INTO completion_rules (programme_id, label, closes_enrolment, min_attendance_pct) VALUES ($1, $2, false, 101)`, [w.programme, `Pct ${t}`]],
        completion_rules_cohort_fk: [`INSERT INTO completion_rules (programme_id, cohort_id, label, closes_enrolment) VALUES ($1, $2, $3, false)`, [w.programme, w.otherCohort, `Cohort ${t}`]],
        completion_rule_items_one_kind: [`INSERT INTO completion_rule_items (rule_id, programme_id) VALUES ($1, $2)`, [rule, w.programme]],
        completion_rule_items_phase_uq: item("phase_id", phase),
        completion_rule_items_assignment_uq: item("assignment_id", task),
        completion_rule_items_session_uq: item("rtt_session_id", session),
        // A requirement of another programme than the rule's...
        completion_rule_items_phase_fk: item("phase_id", otherPhase),
        completion_rule_items_assignment_fk: item("assignment_id", otherTask),
        completion_rule_items_session_fk: item("rtt_session_id", otherSession),
        // ...and a rule that lists requirements moved to another programme (the grid always gives an item its rule's programme, so only this raises the rule's key).
        completion_rule_items_rule_fk: [`UPDATE completion_rules SET programme_id = $2 WHERE id = $1`, [rule, w.other]],
        // A completion record's enrolment deleted.
        enrolment_completions_enrolment_fk: [`DELETE FROM programme_enrolments WHERE id = $1`, [w.enrolment]],
      };
      await c.query(`INSERT INTO enrolment_completions (enrolment_id, programme_id, method, closed_enrolment, reason) VALUES ($1, $2, 'admin', false, 'test')`, [w.enrolment, w.programme]);

      assert.deepEqual(Object.keys(cases).sort(), TABLE.map(([name]) => name).sort(), "a case for each constraint of PLAN 2.2");
      const entity = ADMIN_ENTITIES["programme-staff"]!;
      for (const [name, key] of TABLE) {
        const [sql, params] = cases[name]!;
        const err = await raised(c, sql, params);
        assert.equal(err.constraint, name, `${name}: the database raised ${err.constraint} (${err.code})`);
        assert.equal(CONSTRAINT_MESSAGES[name], key, `${name} is mapped to ${key}`);
        const english = msg("en", key);
        for (const locale of ["en", "hi", "bo"] as const) {
          const said = describeWriteError(translate(locale) as never, entity, err);
          assert.equal(said.text, msg(locale, key), `${locale}: ${name}`);
          assert.equal(said.field, undefined, `${locale}: ${name} is a sentence of its own, not a field's`);
          assert.ok(!said.text.includes(name) && !/violates|constraint/i.test(said.text), `${locale}: ${name} reaches the user`);
          if (locale !== "en") assert.notEqual(said.text, english, `${locale}: ${name} is the English sentence`);
        }
      }

      // The three foreign keys also fire when a listed phase, task or session is deleted: the same sentence.
      for (const [name, parent, id] of [
        ["completion_rule_items_phase_fk", "phases", phase],
        ["completion_rule_items_assignment_fk", "assignments", task],
        ["completion_rule_items_session_fk", "rtt_sessions", session],
      ] as const) {
        const err = await raised(c, `DELETE FROM ${parent} WHERE id = $1`, [id]);
        assert.equal(err.constraint, name, `deleting a listed ${parent} row raised ${err.constraint}`);
        for (const locale of ["en", "hi", "bo"] as const) {
          assert.equal(describeWriteError(translate(locale) as never, entity, err).text, msg(locale, "dbError.completionItemLink"), `${locale}: ${name} on delete`);
        }
      }
    } finally {
      await c.query("ROLLBACK");
    }
    assert.equal((await c.query(`SELECT count(*)::int AS n FROM programmes WHERE name = $1`, [`Tracking ${t}`])).rows[0].n, 0, "nothing is left behind");
  });
});

test("every check, composite key and partial or multi-column unique key of 0051 is mapped or is one only code writes, and every mapped name exists", { skip }, async () => {
  const created = [
    ...new Set([...MIGRATION.matchAll(/CONSTRAINT "([a-z0-9_]+)"/g)].map((m) => m[1]!)),
    ...new Set([...MIGRATION.matchAll(/CREATE (?:UNIQUE )?INDEX "([a-z0-9_]+)"/g)].map((m) => m[1]!)),
  ];
  assert.ok(created.length > 20, `read ${created.length} names from 0051`);
  await withClient(async (c) => {
    const unmapped: string[] = [];
    for (const name of created) {
      if (name in CONSTRAINT_MESSAGES || CODE_ONLY.has(name)) continue;
      const k = (await c.query(`SELECT contype, array_length(conkey, 1) AS n FROM pg_constraint WHERE conname = $1`, [name])).rows;
      const ix = (await c.query(`SELECT i.indisunique AS "unique", i.indpred IS NOT NULL AS partial, array_length(i.indkey::int2[], 1) AS n, i.indexprs IS NOT NULL AS expr
                                   FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = $1 AND c.relkind = 'i'`, [name])).rows;
      if (k.length) {
        const { contype, n } = k[0];
        if (contype === "c" || (contype === "f" && n > 1) || (contype === "u" && n > 1)) unmapped.push(`${name} (${contype})`);
      } else if (ix.length && ix[0].unique && (ix[0].partial || ix[0].n > 1 || ix[0].expr)) {
        unmapped.push(`${name} (unique index)`);
      }
    }
    assert.deepEqual(unmapped, [], "rules with no sentence of their own");

    // The code-only list names rules that exist, so it cannot go stale unseen.
    for (const name of CODE_ONLY) {
      const hit = (await c.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 UNION ALL SELECT 1 FROM pg_class WHERE relname = $1 AND relkind = 'i'`, [name])).rowCount;
      assert.ok(hit, `${name} exists nowhere`);
    }
    // PLAN 2.2's names exist as constraints or indexes (a misspelt one would never fire).
    for (const [name] of TABLE) {
      const hit = (await c.query(`SELECT 1 FROM pg_constraint WHERE conname = $1 UNION ALL SELECT 1 FROM pg_class WHERE relname = $1 AND relkind = 'i'`, [name])).rowCount;
      assert.ok(hit, `${name} exists nowhere`);
    }
  });
});
