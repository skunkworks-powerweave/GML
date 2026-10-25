// The schema for the owner's approvals AP-A..AP-M (spec 172, migration 0051 and
// _post/023): the database rules, in raw SQL, because they are what every
// writer meets -- the grid, a CSV, a script, an older image.
//
// Everything here runs in one transaction that is rolled back, each refusal
// behind a savepoint. The purge with a completion row is in
// seed-after-purge.test.ts: purges must never run from two files at once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { needsDatabase, withClient, tag } from "./_harness.js";

const skip = needsDatabase();
const RTT = "00000000-0000-0000-0000-000000000101";
const ASCEND = "00000000-0000-0000-0000-000000000102";
const POST_023 = readFileSync(new URL("../../packages/db/src/migrations/_post/023_designation_text.sql", import.meta.url), "utf8");
type PgError = { code?: string; constraint?: string; message?: string };

async function rolledBack(body: (c: Client) => Promise<void>): Promise<void> {
  await withClient(async (c) => {
    await c.query("BEGIN");
    try {
      await body(c);
    } finally {
      await c.query("ROLLBACK");
    }
  });
}

const id = async (c: Client, text: string, params: unknown[] = []) => (await c.query(text, params)).rows[0].id as string;

/** `text` is refused by `constraint`; the transaction carries on. */
async function refuses(c: Client, constraint: string, text: string, params: unknown[] = []): Promise<void> {
  await c.query("SAVEPOINT refusal");
  await assert.rejects(c.query(text, params), (e: PgError) => e.constraint === constraint, `${constraint}: ${text} ${JSON.stringify(params)}`);
  await c.query("ROLLBACK TO SAVEPOINT refusal");
}

async function ascendEnrolment(c: Client, t: string) {
  const cohort = await id(c, `INSERT INTO cohorts (programme_id, code, label) VALUES ($1, $2, $3) RETURNING id`, [ASCEND, t.slice(-24), `Cohort ${t}`]);
  const participant = await id(c, `INSERT INTO ascend_participants (full_name, institution_kind) VALUES ($1, 'na') RETURNING id`, [`Dolma ${t}`]);
  const enrolment = await id(
    c,
    `INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3) RETURNING id`,
    [ASCEND, cohort, participant],
  );
  return { cohort, participant, enrolment };
}

test("0051: the source, reviewer and designation CHECKs refuse what the approvals forbid", { skip }, async () => {
  await rolledBack(async (c) => {
    const t = tag("rules-schema");
    const { cohort } = await ascendEnrolment(c, t);

    // AP-A: 'auto' is a source now; anything else still is not.
    const p2 = await id(c, `INSERT INTO ascend_participants (full_name, institution_kind) VALUES ($1, 'na') RETURNING id`, [`Norbu ${t}`]);
    await c.query(`INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, source) VALUES ($1, $2, $3, 'auto')`, [ASCEND, cohort, p2]);
    const p3 = await id(c, `INSERT INTO ascend_participants (full_name, institution_kind) VALUES ($1, 'na') RETURNING id`, [`Tashi ${t}`]);
    await refuses(c, "programme_enrolments_source_check",
      `INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id, source) VALUES ($1, $2, $3, 'trigger')`, [ASCEND, cohort, p3]);

    // AP-E: only a trainer or an indigenous trainer reviews, and nobody does by default.
    const user = await id(c, `INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Reviewer', 'member') RETURNING id`, [randomUUID(), `${t}@example.test`]);
    const role = await id(c, `INSERT INTO programme_staff (user_id, programme_id, staff_role) VALUES ($1, $2, 'trainer') RETURNING id`, [user, ASCEND]);
    assert.equal((await c.query(`SELECT reviews_submissions FROM programme_staff WHERE id = $1`, [role])).rows[0].reviews_submissions, false);
    await c.query(`UPDATE programme_staff SET reviews_submissions = true WHERE id = $1`, [role]);
    await refuses(c, "programme_staff_reviews_check",
      `INSERT INTO programme_staff (user_id, programme_id, staff_role, reviews_submissions) VALUES ($1, $2, 'assistant_trainer', true)`, [user, ASCEND]);
    await refuses(c, "programme_staff_reviews_check", `UPDATE programme_staff SET staff_role = 'support' WHERE id = $1`, [role]);

    // AP-H: 1 to 120 characters, trimmed, or none.
    const leader = (designation: string | null) =>
      `INSERT INTO ascend_participants (full_name, institution_kind, designation) VALUES ('Leader ${t}', 'na', ${designation === null ? "NULL" : `'${designation}'`})`;
    for (const ok of [null, "Z", "Principal", "x".repeat(120)]) await c.query(leader(ok));
    for (const bad of ["", " ", " ZEO", "ZEO ", ` ${"x".repeat(119)}`]) {
      await refuses(c, "ascend_participants_designation_check", leader(bad));
    }
    await c.query("SAVEPOINT long");
    await assert.rejects(c.query(leader("x".repeat(121))), (e: PgError) => e.code === "22001", "longer than varchar(120)");
    await c.query("ROLLBACK TO SAVEPOINT long");
  });
});

test("0051: completion rules, their items and completion records refuse what AP-J forbids", { skip }, async () => {
  await rolledBack(async (c) => {
    const t = tag("rules-completion");
    const { enrolment } = await ascendEnrolment(c, t);
    const rule = await id(c, `INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, true) RETURNING id`, [ASCEND, `Rule ${t}`]);
    const r = (await c.query(`SELECT min_attendance_pct, active FROM completion_rules WHERE id = $1`, [rule])).rows[0];
    assert.deepEqual(r, { min_attendance_pct: 80, active: false }, "80% by default, and off until an admin turns it on");

    await refuses(c, "completion_rules_pct_check", `INSERT INTO completion_rules (programme_id, label, closes_enrolment, min_attendance_pct) VALUES ($1, $2, true, 101)`, [ASCEND, `Over ${t}`]);
    await refuses(c, "completion_rules_pct_check", `INSERT INTO completion_rules (programme_id, label, closes_enrolment, min_attendance_pct) VALUES ($1, $2, true, -1)`, [ASCEND, `Under ${t}`]);
    // RTT is continuing development: a cycle rule, never one that closes the enrolment.
    const cycle = await id(c, `INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, false) RETURNING id`, [RTT, `Cycle ${t}`]);
    await refuses(c, "completion_rules_rtt_cycle_check", `INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, true)`, [RTT, `Closing ${t}`]);
    await refuses(c, "completion_rules_programme_label_uq", `INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, true)`, [ASCEND, `Rule ${t}`]);

    const phase = await id(c, `SELECT id FROM phases WHERE programme_id = $1 ORDER BY sequence LIMIT 1`, [ASCEND]);
    await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, phase_id) VALUES ($1, $2, $3)`, [rule, ASCEND, phase]);
    await refuses(c, "completion_rule_items_one_kind", `INSERT INTO completion_rule_items (rule_id, programme_id) VALUES ($1, $2)`, [rule, ASCEND]);
    await refuses(c, "completion_rule_items_one_kind",
      `INSERT INTO completion_rule_items (rule_id, programme_id, phase_id, rtt_session_id) VALUES ($1, $2, $3, $4)`, [rule, ASCEND, phase, randomUUID()]);
    await refuses(c, "completion_rule_items_phase_uq", `INSERT INTO completion_rule_items (rule_id, programme_id, phase_id) VALUES ($1, $2, $3)`, [rule, ASCEND, phase]);
    // A requirement belongs to the rule's programme: an ASCEND phase is no item of an RTT rule.
    await refuses(c, "completion_rule_items_phase_fk", `INSERT INTO completion_rule_items (rule_id, programme_id, phase_id) VALUES ($1, $2, $3)`, [cycle, RTT, phase]);

    const completion = (cols: Record<string, unknown>) => {
      const all = { enrolment_id: enrolment, programme_id: ASCEND, closed_enrolment: true, ...cols };
      const keys = Object.keys(all);
      return [`INSERT INTO enrolment_completions (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`, Object.values(all)] as const;
    };
    await refuses(c, "enrolment_completions_method_check", ...completion({ method: "manual", reason: "x" }));
    await refuses(c, "enrolment_completions_auto_check", ...completion({ method: "auto" }));
    const admin = await id(c, `INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Admin', 'programme_admin') RETURNING id`, [randomUUID(), `${t}@example.test`]);
    await refuses(c, "enrolment_completions_auto_check", ...completion({ method: "auto", rule_id: rule, recorded_by_user_id: admin }));
    await refuses(c, "enrolment_completions_admin_reason_check", ...completion({ method: "admin" }));
    await refuses(c, "enrolment_completions_lapse_check", ...completion({ method: "admin", reason: "x", lapsed_at: new Date() }));
    await refuses(c, "enrolment_completions_revoke_check", ...completion({ method: "admin", reason: "x", revoked_at: new Date() }));
    await refuses(c, "enrolment_completions_revoke_check", ...completion({ method: "admin", reason: "x", revoke_reason: "wrong person" }));

    // One live record per enrolment and rule, and one live rule-less admin record.
    const [autoSql, autoParams] = completion({ method: "auto", rule_id: rule });
    const live = await id(c, autoSql, [...autoParams]);
    await refuses(c, "enrolment_completions_live_uq", autoSql, [...autoParams]);
    await c.query(`UPDATE enrolment_completions SET revoked_at = now(), revoke_reason = 'wrong person' WHERE id = $1`, [live]);
    await c.query(autoSql, [...autoParams]);
    const [adminSql, adminParams] = completion({ method: "admin", reason: "Attended elsewhere" });
    await c.query(adminSql, [...adminParams]);
    await refuses(c, "enrolment_completions_live_uq", adminSql, [...adminParams]);

    // A completion keeps its enrolment and its rule.
    await refuses(c, "enrolment_completions_enrolment_fk", `DELETE FROM programme_enrolments WHERE id = $1`, [enrolment]);
    await refuses(c, "enrolment_completions_rule_fk", `DELETE FROM completion_rules WHERE id = $1`, [rule]);
  });
});

test("_post/023 carries each listed designation over once, and its self-check raises on a blank label", { skip }, async () => {
  await rolledBack(async (c) => {
    // The file updates and counts every profile: no other file may commit one between its UPDATE and its self-check.
    await c.query(`LOCK TABLE ascend_participants IN SHARE ROW EXCLUSIVE MODE`);
    const t = tag("designation");
    const listed = await id(c, `INSERT INTO designations (label) VALUES ($1) RETURNING id`, [`  Principal ${t} `]);
    const fresh = await id(c, `INSERT INTO ascend_participants (full_name, institution_kind, designation_id) VALUES ($1, 'na', $2) RETURNING id`, [`Dolma ${t}`, listed]);
    const own = await id(c, `INSERT INTO ascend_participants (full_name, institution_kind, designation_id, designation) VALUES ($1, 'na', $2, 'Headmaster') RETURNING id`, [`Norbu ${t}`, listed]);
    const state = async () =>
      (await c.query(`SELECT id, designation, updated_at, ctid::text AS ctid FROM ascend_participants WHERE id = ANY($1) ORDER BY full_name`, [[fresh, own]])).rows;
    const before = await state();

    await c.query(POST_023);
    const once = await state();
    assert.deepEqual(once.map((r) => r.designation), [`Principal ${t}`, "Headmaster"], "the label is copied, trimmed; written text stays");
    assert.deepEqual(once.map((r) => r.updated_at), before.map((r) => r.updated_at), "a data move, not a person's edit");
    assert.equal(once[1].ctid, before[1].ctid, "a profile that has its text is not rewritten");

    await c.query(POST_023);
    assert.deepEqual(await state(), once, "a second run changes nothing");

    await c.query(`INSERT INTO designations (label) VALUES ('   ')`);
    await c.query(`INSERT INTO ascend_participants (full_name, institution_kind, designation_id) VALUES ($1, 'na', (SELECT id FROM designations WHERE label = '   '))`, [`Tashi ${t}`]);
    await c.query("SAVEPOINT blank");
    await assert.rejects(c.query(POST_023), (e: PgError) => /\[_post\/023\] \d+ profiles have a listed designation and no text/.test(e.message ?? ""));
    await c.query("ROLLBACK TO SAVEPOINT blank");
  });
});
