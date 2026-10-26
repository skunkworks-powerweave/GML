// The programme spine as admin data tables (spec 172 F2-03; requirements
// PM-01, PM-02, PM-04, PM-05, AR-01): programmes, cohorts, programme enrolments
// and their per-phase rows can be filled from the grid and by CSV, under rules
// the database also holds but states in words here.
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - the four tables are written by programme_admin and super_admin only;
//     enrolments and their phase rows are compliance records, audited INSIDE the
//     write's transaction (a change cannot land without its audit row);
//   - the RTT programme is built in: it cannot be deleted, nor its code or
//     workflow changed; no programme that has enrolments has its workflow changed;
//   - an enrolment names a cohort of its OWN programme, and a teacher has one
//     open (active or paused) enrolment per programme -- both refused with a
//     sentence naming the field, not a raw foreign-key or unique-index error;
//   - an enrolment names the roster row of its programme's kind (plan D.5, spec
//     172 FLOW-5): RTT takes a teacher, a tracking programme (ASCEND) an ASCEND
//     participant. A teacher enrolled in ASCEND would never see it, so the other
//     kind is refused on its own field, in the grid and in a CSV;
//   - the status is moved with who and when stamped by the server, only when it
//     changes, and the audit row of the change says from/to;
//   - a phase row names a phase of its enrolment's programme; a blank programme
//     is the enrolment's (grid and CSV); who recorded it is stamped;
//   - a CSV names the teacher, programme, cohort, enrolment and phase;
//   - an enrolment with phase rows is not deleted (those rows would vanish
//     unaudited), nor one with a completion record (AP-J), said in words.
//   - the person on an enrolment is fixed once it has attempts, attendance marks
//     or phase rows (the records would pass to someone else), said in words.
//
// Executed: the registry as it is; the real create/update/delete actions and
// the CSV import as a signed-in administrator, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { getTableName } from "drizzle-orm";
import { Client } from "pg";
import { needsDatabase, withClient, tag, DATABASE_URL } from "./_harness.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { withRowFault } from "./_fake_gotrue.ts";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };

const create = async (slug: string, values: Record<string, string>): Promise<State> =>
  (await (await actions()).createRowAction(undefined, form({ entitySlug: slug, ...values }))) as State;
const update = async (slug: string, rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await actions()).updateRowAction(undefined, form({ entitySlug: slug, rowId, ...values }))) as State;
const remove = async (slug: string, rowId: string): Promise<string | null> =>
  redirectOf((await actions()).deleteRowAction(form({ entitySlug: slug, rowId })));

// ── The registry ─────────────────────────────────────────────────────────────

test("the programme tables are admin-only data tables; enrolments and their phases audit inside the write", () => {
  for (const [slug, table] of [
    ["programmes", "programmes"],
    ["cohorts", "cohorts"],
    ["programme-enrolments", "programme_enrolments"],
    ["enrolment-phases", "enrolment_phases"],
  ] as const) {
    const e = ADMIN_ENTITIES[slug];
    assert.ok(e, `${slug} is not registered`);
    assert.equal(getTableName(e.table), table);
    assert.deepEqual([...e.readRoles].sort(), ["programme_admin", "super_admin"], slug);
    assert.deepEqual([...(e.mutateRoles ?? e.readRoles)].sort(), ["programme_admin", "super_admin"], slug);
    // A hyphenated slug is not a valid audit action segment (docs/audit-actions.md).
    if (slug.includes("-")) assert.match(e.auditName ?? "", /^[a-z_]+$/, `${slug} needs an auditName`);
  }
  assert.equal(ADMIN_ENTITIES["programme-enrolments"]!.auditInTransaction, true);
  assert.equal(ADMIN_ENTITIES["enrolment-phases"]!.auditInTransaction, true);
});

test("the RTT programme cannot be deleted, nor its code or workflow changed", async () => {
  const guard = ADMIN_ENTITIES.programmes!.guardMutation!;
  const rtt = { id: RTT, code: "RTT", workflow: "rtt", name: "Refresher Teacher Training" };
  const other = { id: "11111111-1111-4111-8111-111111111111", code: "ASCEND", workflow: "tracking", name: "ASCEND" };
  const db = undefined as never;
  assert.equal((await guard("delete", rtt, undefined, db))?.key, "guard.programmeRttUndeletable");
  assert.equal((await guard("update", rtt, { ...rtt, code: "RTT2" }, db))?.key, "guard.programmeRttFixed");
  assert.equal((await guard("update", rtt, { ...rtt, workflow: "tracking" }, db))?.key, "guard.programmeRttFixed");
  assert.equal(await guard("update", rtt, { ...rtt, name: "RTT, renamed" }, db), null, "its name can change");
  assert.equal(await guard("delete", other, undefined, db), null);
  assert.equal(await guard("update", other, { ...other, code: "ASCEND2" }, db), null);
});

// ── Against the database ─────────────────────────────────────────────────────

type World = {
  f: Fixture;
  t: string;
  t1: string;
  t2: string;
  t1Name: string;
  t2Name: string;
  rttPhase: string;
  rttPhase2: string;
  rttPhase2Label: string;
  prog2: string;
  prog2Code: string;
  cohort2: string;
  cohort2Code: string;
  phase2: string;
  cohortRtt2: string;
  cohortRtt2Code: string;
  padmin: string;
  sadmin: string;
};

async function world(f: Fixture, t: string): Promise<World> {
  const code = t.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase();
  const district = await f.row("districts", { name: `D ${t}`, code: `D${code}` });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `S${code}`.slice(0, 16) });
  const t1Name = `Tenzin ${t}`;
  const t2Name = `Dolma ${t}`;
  const t1 = await f.row("teachers", { school_id: school, full_name: t1Name });
  const t2 = await f.row("teachers", { school_id: school, full_name: t2Name });
  // phases.label is varchar(24) and unique; sequence is unique per programme.
  const rttPhase = await f.row("phases", { label: `P1 ${code}`.slice(0, 24), sequence: 2_000_000 + randomInt(1_000_000_000) });
  const rttPhase2Label = `P2 ${code}`.slice(0, 24);
  const rttPhase2 = await f.row("phases", { label: rttPhase2Label, sequence: 2_000_000 + randomInt(1_000_000_000) });
  const prog2Code = `X${code}`;
  const prog2 = await f.row("programmes", { code: prog2Code, name: `Other ${t}`, workflow: "tracking" });
  const cohort2Code = `C${code}`;
  const cohort2 = await f.row("cohorts", { programme_id: prog2, code: cohort2Code, label: `Other cohort ${t}` });
  const phase2 = await f.row("phases", { label: `Q ${code}`.slice(0, 24), sequence: 1, programme_id: prog2 });
  const cohortRtt2Code = `R${code}`;
  const cohortRtt2 = await f.row("cohorts", { programme_id: RTT, code: cohortRtt2Code, label: `Second RTT cohort ${t}` });
  const padmin = await f.user("programme_admin", "pa");
  const sadmin = await f.user("super_admin", "sa");
  // Enrolments (and, by cascade, their phase rows) go before the teachers, cohorts and phases they hang off,
  // and the teachers are deactivated before that, so no other file's catalog check sees an active teacher
  // without her RTT enrolment (defers run last-registered first).
  f.defer(`DELETE FROM programme_enrolments WHERE teacher_id = ANY($1::uuid[])`, [[t1, t2]]);
  f.defer(`UPDATE teachers SET active = false WHERE id = ANY($1::uuid[])`, [[t1, t2]]);
  return {
    f, t, t1, t2, t1Name, t2Name, rttPhase, rttPhase2, rttPhase2Label, prog2, prog2Code, cohort2, cohort2Code, phase2,
    cohortRtt2, cohortRtt2Code, padmin, sadmin,
  };
}

const as = (id: string, role: string) => signIn({ id, role });

type Audit = { action: string; user_id: string | null; metadata: Record<string, any> };
const auditOf = async (f: Fixture, entityType: string, entityId: string): Promise<Audit[]> =>
  (
    await f.c.query(
      `SELECT action, user_id, metadata FROM audit_log WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at, id`,
      [entityType, entityId],
    )
  ).rows;

const enrolmentIn = async (f: Fixture, teacher: string, cohort: string): Promise<string> =>
  (await f.c.query(`SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND cohort_id = $2`, [teacher, cohort])).rows[0]?.id;

test("the RTT programme refuses a delete and a changed code; another programme and a cohort are made and removed from the grid", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("pe-prog");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.padmin, "programme_admin");
      const location = await remove("programmes", RTT);
      assert.match(location ?? "", /error=locked/, "deleting RTT is refused");
      const changed = await update("programmes", RTT, { code: "RTT9", name: "Refresher Teacher Training", workflow: "rtt", active: "true" });
      assert.equal(changed.ok, false, JSON.stringify(changed));
      assert.match(changed.error ?? "", /built into the system/, JSON.stringify(changed));
      assert.deepEqual((await c.query(`SELECT code, workflow FROM programmes WHERE id = $1`, [RTT])).rows, [{ code: "RTT", workflow: "rtt" }]);

      // A new programme and its cohort, from scratch.
      const code = `N${w.t.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase()}`;
      f.defer(`DELETE FROM programmes WHERE code = $1`, [code]);
      const made = await create("programmes", { code, name: `New ${w.t}`, workflow: "tracking", active: "true" });
      assert.equal(made.ok, true, JSON.stringify(made));
      const { rows: [p] } = await c.query(`SELECT id FROM programmes WHERE code = $1`, [code]);
      f.defer(`DELETE FROM cohorts WHERE programme_id = $1`, [p.id]);
      const backwards = await create("cohorts", { programmeId: p.id, code: "C1", label: "Intake 1", startsOn: "2026-10-10", endsOn: "2026-10-01" });
      assert.equal(backwards.ok, false);
      assert.match(backwards.fieldErrors?.endsOn ?? "", /cannot end before it starts/, JSON.stringify(backwards));
      const cohort = await create("cohorts", { programmeId: p.id, code: "C1", label: "Intake 1", startsOn: "2026-10-01", endsOn: "2026-10-10", status: "planned" });
      assert.equal(cohort.ok, true, JSON.stringify(cohort));
      // A programme with a cohort is not deleted from under it; with the cohort gone it can be.
      assert.match((await remove("programmes", p.id)) ?? "", /error=still_referenced/);
      const { rows: [k] } = await c.query(`SELECT id FROM cohorts WHERE programme_id = $1`, [p.id]);
      assert.equal(await remove("cohorts", k.id), null);
      assert.equal(await remove("programmes", p.id), null);
    } finally {
      await f.cleanup();
    }
  });
});

test("a programme that has enrolments keeps its workflow, in words in each language", { skip }, async () => {
  const { request } = await import("./_ui.js");
  await withClient(async (c) => {
    const t = tag("pe-wf");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const leader = await f.row("ascend_participants", { full_name: `Angmo ${t}`, institution_kind: "na" });
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [leader]);
      as(w.padmin, "programme_admin");
      const values = (workflow: string, name = `Other ${w.t}`) => ({ code: w.prog2Code, name, workflow, active: "true" });
      const workflowOf = async () => (await c.query(`SELECT workflow FROM programmes WHERE id = $1`, [w.prog2])).rows[0].workflow;

      // Nobody enrolled yet: it can still be changed.
      assert.equal((await update("programmes", w.prog2, values("rtt"))).ok, true);
      assert.equal((await update("programmes", w.prog2, values("tracking"))).ok, true);

      await w.f.row("programme_enrolments", { programme_id: w.prog2, cohort_id: w.cohort2, ascend_participant_id: leader });
      const refused = await update("programmes", w.prog2, values("rtt"));
      assert.equal(refused.ok, false, JSON.stringify(refused));
      assert.match(refused.error ?? "", /has 1 enrolment, so its workflow cannot be changed/, JSON.stringify(refused));
      assert.equal(await workflowOf(), "tracking", "nothing changed");
      for (const [locale, script] of [["hi", /कार्यप्रवाह/], ["bo", /ལས་རྒྱུན/]] as const) {
        request.locale = locale;
        const words = await update("programmes", w.prog2, values("rtt"));
        assert.match(words.error ?? "", script, `${locale}: ${JSON.stringify(words)}`);
        assert.doesNotMatch(words.error ?? "", /enrolment/, `${locale}: no English`);
      }
      request.locale = "en";

      // Its name and Active flag are not the workflow, and stay editable.
      assert.equal((await update("programmes", w.prog2, values("tracking", `Renamed ${w.t}`))).ok, true);

      // With the enrolment gone it can change again.
      await c.query(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [leader]);
      assert.equal((await update("programmes", w.prog2, values("rtt"))).ok, true);
      assert.equal(await workflowOf(), "rtt");
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("a workflow change waits for an enrolment being added to the programme, then finds it and is refused", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("pe-wf-race");
    const f = fixture(c, t);
    const a = new Client({ connectionString: DATABASE_URL });
    await a.connect();
    try {
      const w = await world(f, t);
      const leader = await f.row("ascend_participants", { full_name: `Angmo ${t}`, institution_kind: "na" });
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [leader]);
      as(w.padmin, "programme_admin");
      const workflowOf = async () => (await c.query(`SELECT workflow FROM programmes WHERE id = $1`, [w.prog2])).rows[0].workflow;

      // The enrolment is not committed, so a count cannot see it; its only key into the programme is its cohort.
      await a.query("BEGIN");
      await a.query(`INSERT INTO programme_enrolments (programme_id, cohort_id, ascend_participant_id) VALUES ($1, $2, $3)`, [w.prog2, w.cohort2, leader]);
      const changing = update("programmes", w.prog2, { code: w.prog2Code, name: `Other ${t}`, workflow: "rtt", active: "true" });
      const pid = (await a.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      let waited = false;
      const until = Date.now() + 5_000;
      while (!waited && Date.now() < until) {
        waited = (await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rows[0].n > 0;
        if (!waited) await new Promise((done) => setTimeout(done, 50));
      }
      await a.query("COMMIT");
      const refused = await changing;
      assert.ok(waited, "the change did not wait for the enrolment being added");
      assert.equal(refused.ok, false, JSON.stringify(refused));
      assert.match(refused.error ?? "", /has 1 enrolment, so its workflow cannot be changed/, JSON.stringify(refused));
      assert.equal(await workflowOf(), "tracking", "nothing changed");
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await a.end();
      await f.cleanup();
    }
  });
});

test("an enrolment names a cohort of its own programme and one open enrolment per teacher and programme, in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("pe-rules");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.padmin, "programme_admin");
      const base = { programmeId: RTT, cohortId: RTT_ALL, teacherId: w.t1, status: "active", source: "manual" };

      // A cohort of another programme: a sentence on the field, not a foreign-key error.
      const wrongCohort = await create("programme-enrolments", { ...base, cohortId: w.cohort2 });
      assert.equal(wrongCohort.ok, false, JSON.stringify(wrongCohort));
      assert.match(wrongCohort.fieldErrors?.cohortId ?? "", new RegExp(`belongs to ${w.prog2Code}`), JSON.stringify(wrongCohort));
      assert.doesNotMatch(JSON.stringify(wrongCohort), /violates|foreign key|constraint|programme_enrolments_/i);
      assert.equal(await enrolmentIn(w.f, w.t1, w.cohort2), undefined);

      // An open enrolment needs no end date; a closed one does.
      const dated = await create("programme-enrolments", { ...base, endedOn: "2026-10-05" });
      assert.match(dated.fieldErrors?.endedOn ?? "", /no end date/, JSON.stringify(dated));

      // Her open RTT-ALL enrolment is the automatic one (_post/024): a second, by hand, is refused in words.
      const first = await create("programme-enrolments", base);
      assert.equal(first.ok, false, JSON.stringify(first));
      assert.match(first.fieldErrors?.teacherId ?? "", /already has an open enrolment in this programme \(cohort RTT-ALL\)/, JSON.stringify(first));
      const id = await enrolmentIn(w.f, w.t1, RTT_ALL);
      assert.ok(id);
      const created = (await c.query(`SELECT status_changed_at FROM programme_enrolments WHERE id = $1`, [id])).rows[0];
      const auto = { ...base, source: "auto" };

      // The same teacher, the same programme, another cohort: refused, naming the open one.
      const second = await create("programme-enrolments", { ...base, cohortId: w.cohortRtt2 });
      assert.equal(second.ok, false, JSON.stringify(second));
      assert.match(second.fieldErrors?.teacherId ?? "", /already has an open enrolment in this programme \(cohort RTT-ALL\)/, JSON.stringify(second));
      assert.doesNotMatch(JSON.stringify(second), /duplicate key|unique constraint|programme_enrolments_/i);
      // A tracking programme (ASCEND) enrols participants, not teachers: said on the teacher field.
      const elsewhere = await create("programme-enrolments", { ...base, programmeId: w.prog2, cohortId: w.cohort2 });
      assert.equal(elsewhere.ok, false, JSON.stringify(elsewhere));
      assert.match(elsewhere.fieldErrors?.teacherId ?? "", new RegExp(`${w.prog2Code} enrols ASCEND participants, not teachers`), JSON.stringify(elsewhere));
      assert.match(elsewhere.fieldErrors?.teacherId ?? "", /ASCEND participant profile linked to her login/);
      assert.doesNotMatch(JSON.stringify(elsewhere), /violates|constraint|programme_enrolments_/i);
      assert.equal(await enrolmentIn(w.f, w.t1, w.cohort2), undefined);

      // Closing it needs the date it ended; the status change is stamped with the NEW actor.
      const noDate = await update("programme-enrolments", id, { ...auto, status: "withdrawn" });
      assert.match(noDate.fieldErrors?.endedOn ?? "", /needs the date it ended/, JSON.stringify(noDate));
      await new Promise((r) => setTimeout(r, 20));
      as(w.sadmin, "super_admin");
      const closed = await update("programme-enrolments", id, { ...auto, status: "withdrawn", endedOn: "2026-10-05", statusReason: "transferred out" });
      assert.equal(closed.ok, true, JSON.stringify(closed));
      const after = (await c.query(`SELECT status, status_changed_at, status_changed_by_user_id, updated_at FROM programme_enrolments WHERE id = $1`, [id])).rows[0];
      assert.equal(after.status, "withdrawn");
      assert.equal(after.status_changed_by_user_id, w.sadmin, "who moved the status is the server's, not the form's");
      assert.ok(after.status_changed_at > created.status_changed_at, "when it moved");
      const log = await auditOf(f, "programme-enrolments", id);
      const move = log.find((a) => a.action === "admin.row.update");
      assert.ok(move, "the status change is audited");
      assert.equal(move.user_id, w.sadmin);
      assert.deepEqual(move.metadata.changes.status, { from: "active", to: "withdrawn" });
      assert.equal(move.metadata.changes.statusChangedByUserId.to, w.sadmin);

      // An edit that leaves the status alone leaves the stamp alone.
      as(w.padmin, "programme_admin");
      const note = await update("programme-enrolments", id, { ...auto, status: "withdrawn", endedOn: "2026-10-05", statusReason: "moved to Kargil" });
      assert.equal(note.ok, true, JSON.stringify(note));
      const kept = (await c.query(`SELECT status_reason, status_changed_at, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [id])).rows[0];
      assert.equal(kept.status_reason, "moved to Kargil");
      assert.equal(kept.status_changed_by_user_id, w.sadmin);
      assert.deepEqual(kept.status_changed_at, after.status_changed_at);

      // Once closed, a new open enrolment in another cohort is allowed: stamped with who and
      // when, and audited in the same transaction (no waiting for a row).
      const again = await create("programme-enrolments", { ...base, cohortId: w.cohortRtt2 });
      assert.equal(again.ok, true, JSON.stringify(again));
      const againId = await enrolmentIn(w.f, w.t1, w.cohortRtt2);
      const made = (await c.query(`SELECT status_changed_at, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [againId])).rows[0];
      assert.equal(made.status_changed_by_user_id, w.padmin);
      assert.ok(made.status_changed_at instanceof Date);
      assert.deepEqual((await auditOf(f, "programme-enrolments", againId)).map((a) => [a.action, a.user_id]), [["admin.row.create", w.padmin]]);
    } finally {
      await f.cleanup();
    }
  });
});

test("an ASCEND participant is enrolled from the grid; both people or neither is refused, and one open enrolment per programme, in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("pe-ascend");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const leader = await f.row("ascend_participants", { full_name: `Angmo ${t}`, institution_kind: "na" });
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [leader]);
      const cohort3 = await f.row("cohorts", { programme_id: w.prog2, code: `D${w.cohort2Code}`.slice(0, 16), label: `Third cohort ${t}` });
      as(w.padmin, "programme_admin");
      const base = { programmeId: w.prog2, cohortId: w.cohort2, status: "active", source: "manual" };

      const neither = await create("programme-enrolments", base);
      assert.equal(neither.ok, false, JSON.stringify(neither));
      assert.match(neither.fieldErrors?.teacherId ?? "", /exactly one person/, JSON.stringify(neither));
      const both = await create("programme-enrolments", { ...base, teacherId: w.t1, ascendParticipantId: leader });
      assert.match(both.fieldErrors?.teacherId ?? "", /exactly one person/, JSON.stringify(both));

      // An ASCEND participant is not enrolled in RTT, which takes teachers: said on her field.
      const inRtt = await create("programme-enrolments", { programmeId: RTT, cohortId: RTT_ALL, ascendParticipantId: leader, status: "active", source: "manual" });
      assert.equal(inRtt.ok, false, JSON.stringify(inRtt));
      assert.match(inRtt.fieldErrors?.ascendParticipantId ?? "", /RTT enrols teachers, not ASCEND participants/, JSON.stringify(inRtt));
      assert.equal(inRtt.fieldErrors?.teacherId, undefined);
      // Both sentences are in Hindi and Bhoti too.
      const { request } = await import("./_ui.js");
      const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
      try {
        for (const locale of ["hi", "bo"] as const) {
          request.locale = locale;
          const words = (loadMessages(locale) as any).adminData.validation;
          const teacher = await create("programme-enrolments", { ...base, teacherId: w.t1 });
          assert.equal(teacher.fieldErrors?.teacherId, words.enrolmentTeacherInTracking.replace("{programme}", w.prog2Code), locale);
          // The summary names the field as the form labels it, not by its key ("teacherId: ...", e2e 05).
          const label = (loadMessages(locale) as any).adminData.entities["programme-enrolments"].columns.teacherId as string;
          assert.equal(teacher.error, `${label}: ${teacher.fieldErrors?.teacherId}`, locale);
          const participant = await create("programme-enrolments", { programmeId: RTT, cohortId: RTT_ALL, ascendParticipantId: leader, status: "active", source: "manual" });
          assert.equal(participant.fieldErrors?.ascendParticipantId, words.enrolmentParticipantInRtt.replace("{programme}", "RTT"), locale);
        }
      } finally {
        request.locale = "en";
      }

      const made = await create("programme-enrolments", { ...base, ascendParticipantId: leader });
      assert.equal(made.ok, true, JSON.stringify(made));
      const { rows } = await c.query(`SELECT teacher_id, cohort_id FROM programme_enrolments WHERE ascend_participant_id = $1`, [leader]);
      assert.deepEqual(rows, [{ teacher_id: null, cohort_id: w.cohort2 }]);

      const second = await create("programme-enrolments", { ...base, cohortId: cohort3, ascendParticipantId: leader });
      assert.equal(second.ok, false, JSON.stringify(second));
      assert.match(second.fieldErrors?.ascendParticipantId ?? "", new RegExp(`already has an open enrolment in this programme \\(cohort ${w.cohort2Code}\\)`), JSON.stringify(second));
      assert.doesNotMatch(JSON.stringify(second), /duplicate key|unique constraint|programme_enrolments_/i);

      // A teacher enrolled in ASCEND before the rule (a row put there by SQL) can still be closed
      // from the grid: only a change of programme or person is judged again.
      const legacy = await f.row("programme_enrolments", { programme_id: w.prog2, cohort_id: cohort3, teacher_id: w.t2 });
      const legacyForm = { programmeId: w.prog2, cohortId: cohort3, teacherId: w.t2, source: "manual" };
      const closed = await update("programme-enrolments", legacy, { ...legacyForm, status: "withdrawn", endedOn: "2026-10-05" });
      assert.equal(closed.ok, true, JSON.stringify(closed));
      const repointed = await update("programme-enrolments", legacy, { ...legacyForm, teacherId: w.t1, status: "withdrawn", endedOn: "2026-10-05" });
      assert.equal(repointed.ok, false, JSON.stringify(repointed));
      assert.match(repointed.fieldErrors?.teacherId ?? "", /enrols ASCEND participants, not teachers/, JSON.stringify(repointed));
    } finally {
      await f.cleanup();
    }
  });
});

test("an enrolment's status change is undone when its audit row cannot be written", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("pe-fault");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.padmin, "programme_admin");
      // Her automatic RTT-ALL enrolment (_post/024).
      const base = { programmeId: RTT, cohortId: RTT_ALL, teacherId: w.t2, source: "auto" };
      const id = await enrolmentIn(f, w.t2, RTT_ALL);
      const result = await withRowFault(
        c,
        "audit_log",
        "INSERT",
        `NEW.entity_type = 'programme-enrolments' AND NEW.entity_id = '${id}' AND NEW.action = 'admin.row.update'`,
        () => update("programme-enrolments", id, { ...base, status: "paused" }),
      );
      assert.equal(result.ok, false, JSON.stringify(result));
      const row = (await c.query(`SELECT status FROM programme_enrolments WHERE id = $1`, [id])).rows[0];
      assert.equal(row.status, "active", "no audit row, no change");
    } finally {
      await f.cleanup();
    }
  });
});

test("a CSV names the person, programme and cohort, and refuses a cohort of another programme and the wrong kind of person in words", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("pe-csv");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const leaderName = `Angmo ${t}`;
      const leader = await f.row("ascend_participants", { full_name: leaderName, institution_kind: "na" });
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [leader]);
      as(w.padmin, "programme_admin");
      const file = [
        "programme,cohort,teacher,ascendParticipant",
        // programme by code, cohort by "programme · cohort", participant by name: all spellings the form's lists show
        `${w.prog2Code},${w.prog2Code} · ${w.cohort2Code},,${leaderName}`,
        // a cohort of another programme
        `RTT,${w.prog2Code} · ${w.cohort2Code},${w.t1Name},`,
        // a teacher nobody has
        `RTT,RTT · RTT-ALL,Nobody ${t},`,
        // any spelling of her name finds her, and her automatic RTT-ALL enrolment (_post/024) refuses a second
        `rtt,rtt · rtt-all,  ${w.t1Name.toUpperCase()}  ,`,
        // a teacher in ASCEND, an ASCEND participant in RTT: the other kind of person
        `${w.prog2Code},${w.prog2Code} · ${w.cohort2Code},${w.t2Name},`,
        `RTT,RTT · RTT-ALL,,${leaderName}`,
      ].join("\n");
      const r = await importCsv("programme-enrolments", file);
      assert.equal(r.inserted, 1, JSON.stringify(r));
      const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
      assert.deepEqual(Object.keys(byLine).sort(), ["3", "4", "5", "6", "7"], JSON.stringify(r.errors));
      assert.match(byLine[3] ?? "", /That cohort belongs to/, JSON.stringify(r.errors));
      assert.match(byLine[4] ?? "", /no record is named "Nobody/, JSON.stringify(r.errors));
      assert.match(byLine[5] ?? "", /^teacherId: .*already has an open enrolment in this programme \(cohort RTT-ALL\)/, JSON.stringify(r.errors));
      assert.match(byLine[6] ?? "", /^teacherId: .*enrols ASCEND participants, not teachers/, JSON.stringify(r.errors));
      assert.match(byLine[7] ?? "", /^ascendParticipantId: RTT enrols teachers, not ASCEND participants/, JSON.stringify(r.errors));
      assert.doesNotMatch(JSON.stringify(r.errors), /violates|constraint/i);
      assert.equal(await enrolmentIn(f, w.t2, w.cohort2), undefined, "the teacher was not enrolled in ASCEND");

      const e2 = (await c.query(`SELECT id FROM programme_enrolments WHERE ascend_participant_id = $1 AND cohort_id = $2`, [leader, w.cohort2])).rows[0]?.id;
      assert.ok(e2, "the named row landed");
      assert.deepEqual(
        (await c.query(`SELECT source FROM programme_enrolments WHERE teacher_id = $1`, [w.t1])).rows,
        [{ source: "auto" }],
        "her one RTT enrolment is still the automatic one",
      );
      const row = (await c.query(`SELECT programme_id, status, source, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [e2])).rows[0];
      assert.equal(row.programme_id, w.prog2);
      assert.equal(row.status, "active");
      assert.equal(row.source, "manual");
      assert.equal(row.status_changed_by_user_id, w.padmin, "an import stamps the importer too");
      // Each imported record is audited in its own transaction.
      assert.deepEqual((await auditOf(f, "programme-enrolments", e2)).map((a) => [a.action, a.metadata.op]), [["admin.row.create", "import"]]);
    } finally {
      await f.cleanup();
    }
  });
});

test("an enrolment's phase row takes the enrolment's programme, must be a phase of it, and records who", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("pe-phase");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.padmin, "programme_admin");
      const enrolment = await enrolmentIn(f, w.t1, RTT_ALL); // her automatic one (_post/024)

      // Blank programme: the enrolment's.
      const made = await create("enrolment-phases", { enrolmentId: enrolment, phaseId: w.rttPhase, status: "in_progress" });
      assert.equal(made.ok, true, JSON.stringify(made));
      const { rows: [row] } = await c.query(`SELECT id, programme_id, recorded_by_user_id FROM enrolment_phases WHERE enrolment_id = $1 AND phase_id = $2`, [enrolment, w.rttPhase]);
      assert.equal(row.programme_id, RTT);
      assert.equal(row.recorded_by_user_id, w.padmin);
      assert.deepEqual((await auditOf(f, "enrolment-phases", row.id)).map((a) => a.action), ["admin.row.create"]);

      // A phase of another programme, and a programme that is not the enrolment's.
      const otherPhase = await create("enrolment-phases", { enrolmentId: enrolment, phaseId: w.phase2, status: "in_progress" });
      assert.equal(otherPhase.ok, false, JSON.stringify(otherPhase));
      assert.match(otherPhase.fieldErrors?.phaseId ?? "", /must be a phase of the enrolment's programme, RTT/, JSON.stringify(otherPhase));
      const otherProgramme = await create("enrolment-phases", { enrolmentId: enrolment, programmeId: w.prog2, phaseId: w.rttPhase2, status: "in_progress" });
      assert.match(otherProgramme.fieldErrors?.programmeId ?? "", /must be the enrolment's programme, RTT/, JSON.stringify(otherProgramme));
      assert.doesNotMatch(JSON.stringify([otherPhase, otherProgramme]), /violates|foreign key|constraint/i);

      // Completed needs its date; any other status has none. The edit stamps its actor.
      as(w.sadmin, "super_admin");
      const undated = await update("enrolment-phases", row.id, { enrolmentId: enrolment, phaseId: w.rttPhase, status: "completed" });
      assert.match(undated.fieldErrors?.completedOn ?? "", /needs the date it was completed/, JSON.stringify(undated));
      const done = await update("enrolment-phases", row.id, { enrolmentId: enrolment, phaseId: w.rttPhase, status: "completed", completedOn: "2026-10-01" });
      assert.equal(done.ok, true, JSON.stringify(done));
      const completed = (await c.query(`SELECT status, completed_on::text AS completed_on, recorded_by_user_id, programme_id FROM enrolment_phases WHERE id = $1`, [row.id])).rows[0];
      assert.deepEqual(completed, { status: "completed", completed_on: "2026-10-01", recorded_by_user_id: w.sadmin, programme_id: RTT });

      // A CSV: the enrolment and the phase by name, the programme left out.
      const csvResult = await importCsv(
        "enrolment-phases",
        ["enrolment,phase,status", `${w.t1Name} · RTT · RTT-ALL,${w.rttPhase2Label},in_progress`].join("\n"),
      );
      assert.equal(csvResult.inserted, 1, JSON.stringify(csvResult));
      const viaCsv = (await c.query(`SELECT programme_id FROM enrolment_phases WHERE enrolment_id = $1 AND phase_id = $2`, [enrolment, w.rttPhase2])).rows[0];
      assert.equal(viaCsv.programme_id, RTT, "a CSV row's blank programme is the enrolment's too");
      const bad = await importCsv("enrolment-phases", ["enrolmentId,phaseId,status", `${enrolment},${w.phase2},in_progress`].join("\n"));
      assert.equal(bad.inserted, 0, JSON.stringify(bad));
      assert.match(bad.errors[0]?.message ?? "", /phase of the enrolment's programme/, JSON.stringify(bad));

      // An enrolment with phase rows is not deleted from under them: they would go unaudited.
      assert.match((await remove("programme-enrolments", enrolment)) ?? "", /error=locked/);
      assert.ok(await enrolmentIn(f, w.t1, RTT_ALL), "the enrolment is still there");
      const phaseRows = (await c.query(`SELECT id FROM enrolment_phases WHERE enrolment_id = $1`, [enrolment])).rows;
      for (const p of phaseRows) assert.equal(await remove("enrolment-phases", p.id), null);
      // An active teacher keeps her RTT enrolment (L-9): it goes once she is inactive.
      assert.match((await remove("programme-enrolments", enrolment)) ?? "", /error=locked/, "an active teacher's RTT enrolment is deleted");
      await c.query(`UPDATE teachers SET active = false WHERE id = $1`, [w.t1]);
      assert.equal(await remove("programme-enrolments", enrolment), null, "with its phase rows removed (and audited), it can go");
      // The refused attempts are logged as failures; the delete itself is audited in its transaction.
      assert.deepEqual(
        (await auditOf(f, "programme-enrolments", enrolment)).map((a) => a.action),
        ["admin.row.delete.failed", "admin.row.delete.failed", "admin.row.delete"],
      );
    } finally {
      await f.cleanup();
    }
  });
});

test("an enrolment completed on the cohort page keeps its completion record: the grid refuses its delete in words, in each language", { skip }, async () => {
  const { completionAction } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/cohorts/[id]/actions.ts");
  const { default: AdminGridPage } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
  const { render, withAppRouter, decodeEntities, request } = await import("./_ui.js");
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  await withClient(async (c) => {
    const t = tag("pe-completed");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const participant = await f.row("ascend_participants", { full_name: `Angmo ${t}`, institution_kind: "na" });
      const enrolment = await f.row("programme_enrolments", { programme_id: w.prog2, cohort_id: w.cohort2, ascend_participant_id: participant });
      f.defer(`DELETE FROM enrolment_completions WHERE enrolment_id = $1`, [enrolment]);
      as(w.padmin, "programme_admin");
      assert.equal(
        await redirectOf(completionAction(form({ cohortId: w.cohort2, enrolmentId: enrolment, outcome: "completed", reason: "Met the requirements" }))),
        `/admin/programmes/cohorts/${w.cohort2}?done=completed`,
      );
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM enrolment_completions WHERE enrolment_id = $1`, [enrolment])).rows[0].n, 1);

      // Another administrator deletes it from the grid: the record holds it, and the page says why.
      as(w.sadmin, "super_admin");
      const location = (await remove("programme-enrolments", enrolment)) ?? "";
      const query = new URL(location, "http://x").searchParams;
      assert.deepEqual(Object.fromEntries(query), { error: "refused", constraint: "enrolment_completions_enrolment_fk" }, location);
      try {
        for (const locale of ["en", "hi", "bo"] as const) {
          request.locale = locale;
          request.cookies = { "gml-device": "desktop" };
          const html = await render(
            withAppRouter(await AdminGridPage({ params: Promise.resolve({ entity: "programme-enrolments" }), searchParams: Promise.resolve(Object.fromEntries(query)) })),
          );
          const said = /data-testid="grid-error"[^>]*>([^<]*)</.exec(html)?.[1];
          const words = (loadMessages(locale) as any).adminData.dbError.enrolmentHasCompletion as string;
          assert.equal(said && decodeEntities(said), words, `${locale}: said in words`);
          assert.doesNotMatch(html, /enrolment_completions_enrolment_fk|violates/, `${locale}: no constraint name`);
        }
      } finally {
        request.locale = "en";
      }
      assert.equal((await c.query(`SELECT status FROM programme_enrolments WHERE id = $1`, [enrolment])).rows[0]?.status, "completed", "the enrolment stands");
    } finally {
      await f.cleanup();
    }
  });
});

// SEC-6: attempts (and the evidence files served through ownAttempt), feedback, marks and
// phases follow the enrolment, so changing who it is for handed them to someone else.
test("SEC-6: the person on an enrolment is fixed once it has attempts, marks or phases -- from the grid, a CSV and raw SQL; one without records can still be repointed", { skip }, async () => {
  const { importCsv } = await csv();
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  const { request } = await import("./_ui.js");
  await withClient(async (c) => {
    const t = tag("pe-person");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      as(w.padmin, "programme_admin");
      const person = (name: string) => f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "na" });
      const [dolma, tashi, pema, anna] = [await person("Dolma"), await person("Tashi"), await person("Pema"), await person("Anna")];
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = ANY($1::uuid[])`, [[dolma, tashi, pema, anna]]);
      const enrol = (participant: string) => f.row("programme_enrolments", { programme_id: w.prog2, cohort_id: w.cohort2, ascend_participant_id: participant });
      const withAttempt = await enrol(dolma);
      const withMark = await enrol(tashi);
      const bare = await enrol(pema);
      // Her automatic RTT-ALL enrolment (_post/024); Dolma's is closed, so repointing Tenzin's to her meets only SEC-6
      // in SQL. The grid refuses it first, as it refuses moving any RTT enrolment to another person (L-9).
      const rttWithPhase = await enrolmentIn(f, w.t1, RTT_ALL);
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = '2026-01-01' WHERE teacher_id = $1`, [w.t2]);

      const task = await f.row("assignments", { programme_id: w.prog2, cohort_id: null, title: `Plan ${t}` });
      await f.row("assignment_submissions", { assignment_id: task, programme_id: w.prog2, enrolment_id: withAttempt, attempt: 1 });
      const session = await f.row("rtt_sessions", { programme_id: w.prog2, cohort_id: w.cohort2, sequence: 1, title: `S1 ${t}`, scheduled_at: new Date() });
      await f.row("rtt_attendance", { rtt_session_id: session, enrolment_id: withMark, status: "present" });
      await f.row("enrolment_phases", { enrolment_id: rttWithPhase, programme_id: RTT, phase_id: w.rttPhase, status: "in_progress" });

      const personOf = async (id: string) =>
        (await c.query(`SELECT teacher_id, ascend_participant_id FROM programme_enrolments WHERE id = $1`, [id])).rows[0] as { teacher_id: string | null; ascend_participant_id: string | null };
      const base = { programmeId: w.prog2, cohortId: w.cohort2, status: "active", source: "manual" };
      const rttBase = { programmeId: RTT, cohortId: RTT_ALL, status: "active", source: "auto" };
      const words = (loadMessages("en") as any).adminData.dbError.enrolmentHasRecords as string;
      assert.ok(words.length > 0 && !/programme_enrolment_person_fixed/.test(words));

      // The grid: said in words, nothing changed, whichever record the enrolment holds.
      for (const [why, id, values, before] of [
        ["an attempt", withAttempt, { ...base, ascendParticipantId: anna }, { teacher_id: null, ascend_participant_id: dolma }],
        ["an attendance mark", withMark, { ...base, ascendParticipantId: anna }, { teacher_id: null, ascend_participant_id: tashi }],
      ] as const) {
        const refused = await update("programme-enrolments", id, values);
        assert.equal(refused.ok, false, `${why}: ${JSON.stringify(refused)}`);
        assert.equal(refused.error, words, `${why}: in words, no constraint name`);
        assert.deepEqual(await personOf(id), before, `${why}: the refused change changed nothing`);
      }
      // A phase record: the grid refuses an RTT enrolment's new teacher on its own rule (L-9).
      const rttMoved = await update("programme-enrolments", rttWithPhase, { ...rttBase, teacherId: w.t2 });
      assert.equal(rttMoved.fieldErrors?.teacherId, (loadMessages("en") as any).adminData.validation.enrolmentRttStays, JSON.stringify(rttMoved));
      assert.deepEqual(await personOf(rttWithPhase), { teacher_id: w.t1, ascend_participant_id: null }, "a phase record: nothing changed");
      // The same sentence in Hindi and Bhoti.
      try {
        for (const locale of ["hi", "bo"] as const) {
          request.locale = locale;
          const said = ((loadMessages(locale) as any).adminData.dbError.enrolmentHasRecords) as string;
          const refused = await update("programme-enrolments", withAttempt, { ...base, ascendParticipantId: anna });
          assert.equal(refused.error, said, locale);
          assert.notEqual(said, words, locale);
        }
      } finally {
        request.locale = "en";
      }

      // Any writer: raw SQL, to a participant or a teacher, or from one kind of person to the other.
      const rule = (e: { code?: string; constraint?: string }) => e.code === "23514" && e.constraint === "programme_enrolment_person_fixed";
      await assert.rejects(c.query(`UPDATE programme_enrolments SET ascend_participant_id = $2 WHERE id = $1`, [withAttempt, anna]), rule, "attempt, raw SQL");
      await assert.rejects(c.query(`UPDATE programme_enrolments SET ascend_participant_id = $2 WHERE id = $1`, [withMark, anna]), rule, "mark, raw SQL");
      await assert.rejects(c.query(`UPDATE programme_enrolments SET teacher_id = $2 WHERE id = $1`, [rttWithPhase, w.t2]), rule, "phase, raw SQL");
      await assert.rejects(c.query(`UPDATE programme_enrolments SET teacher_id = $2, ascend_participant_id = NULL WHERE id = $1`, [rttWithPhase, w.t2]), rule, "phase, both columns");
      // A CSV update by id goes through the same table.
      const viaCsv = await importCsv("programme-enrolments", ["id,programme,cohort,ascendParticipant", `${withAttempt},${w.prog2Code},${w.prog2Code} · ${w.cohort2Code},Anna ${t}`].join("\n"));
      assert.equal(viaCsv.errors.length, 1, JSON.stringify(viaCsv));
      assert.equal(viaCsv.errors[0]!.message, words, JSON.stringify(viaCsv));
      assert.deepEqual(await personOf(withAttempt), { teacher_id: null, ascend_participant_id: dolma });

      // What is not the person stays editable, and writing the same person again is no change.
      assert.equal((await update("programme-enrolments", withAttempt, { ...base, ascendParticipantId: dolma, status: "paused", statusReason: "away" })).ok, true, "status, same person");
      await c.query(`UPDATE programme_enrolments SET ascend_participant_id = ascend_participant_id, teacher_id = teacher_id, status = 'active' WHERE id = $1`, [withAttempt]);

      // A closed enrolment is a record too: an RTT one with only its outcome, say.
      const sonam = await person("Sonam");
      f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = $1`, [sonam]);
      const closed = await f.row("programme_enrolments", { programme_id: w.prog2, cohort_id: w.cohort2, ascend_participant_id: sonam, status: "completed", ended_on: new Date() });
      await assert.rejects(c.query(`UPDATE programme_enrolments SET ascend_participant_id = $2 WHERE id = $1`, [closed, dolma]), rule, "closed, raw SQL");

      // No records yet: the person can still be corrected.
      const fixed = await update("programme-enrolments", bare, { ...base, ascendParticipantId: anna });
      assert.equal(fixed.ok, true, JSON.stringify(fixed));
      assert.deepEqual(await personOf(bare), { teacher_id: null, ascend_participant_id: anna });
    } finally {
      await f.cleanup();
    }
  });
});

// ── The grids ────────────────────────────────────────────────────────────────

test("each grid renders in English, Hindi and Bhoti, naming the links it holds instead of printing ids", { skip }, async () => {
  const { render, withAppRouter, request, decodeEntities } = await import("./_ui.js");
  const { default: AdminGridPage } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
  const { loadMessages } = await import("../../apps/web/src/i18n/config.ts");
  const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
  await withClient(async (c) => {
    const t = tag("pe-grid");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const enrolment = await enrolmentIn(f, w.t1, RTT_ALL); // her automatic one (_post/024)
      await f.row("enrolment_phases", { enrolment_id: enrolment, programme_id: RTT, phase_id: w.rttPhase, status: "in_progress" });
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.padmin, "programme_admin");
        request.locale = locale;
        request.cookies = { "gml-device": "desktop" };
        const label = (slug: string) => (loadMessages(locale) as any).adminData.entities[slug].label as string;
        // Every teacher written by a file running beside this one has an RTT enrolment (_post/024), so a
        // grid of 50 rows shows hers only when narrowed to her.
        const narrowed: Record<string, Record<string, string>> = {
          "programme-enrolments": { "filter[teacherId]": w.t1 },
          "enrolment-phases": { "filter[enrolmentId]": enrolment },
        };
        for (const slug of ["programmes", "cohorts", "programme-enrolments", "enrolment-phases"]) {
          const html = text(await render(withAppRouter(await AdminGridPage({ params: Promise.resolve({ entity: slug }), searchParams: Promise.resolve(narrowed[slug] ?? {}) }))));
          assert.ok(html.includes(label(slug)), `${locale}: ${slug}'s title is on its grid`);
          if (slug === "programme-enrolments") {
            assert.ok(html.includes(w.t1Name) && html.includes("All RTT participants"), `${locale}: the enrolment names its teacher and cohort`);
            assert.ok(!html.includes(w.t1), `${locale}: the teacher's id is printed instead of her name`);
          }
          if (slug === "enrolment-phases") {
            assert.ok(html.includes(`${w.t1Name} · RTT · RTT-ALL`), `${locale}: the phase row names its enrolment`);
            assert.ok(html.includes(`P1 `), `${locale}: and its phase`);
            assert.ok(!html.includes(enrolment), `${locale}: the enrolment's id is printed instead of its name`);
          }
        }
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});
