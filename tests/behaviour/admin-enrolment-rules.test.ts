// The Programme enrolments grid's rules about WHO moves a status and WHY
// (spec 172 AP-J, SEC-7; area 2 section 4; area 1 A.9), and the grid's
// non-blocking notices (area 2 section 3.2).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - an administrator never sets the status of her OWN enrolment, as the
//     teacher (RTT) or as the ASCEND participant: not through the Status column,
//     not by a CSV line; another administrator does. Enrolling herself as active
//     stays allowed. Nor does she take her own closed enrolment to another
//     programme or cohort, or delete it, and a CSV line is judged again
//     against the row it locks, so an outcome recorded meanwhile stands;
//   - moving an enrolment into or out of an outcome (completed, not completed)
//     needs a reason typed for that change: blank, or the stored one, is refused
//     on Reason;
//   - an inactive teacher has no open RTT enrolment: a grid add, a reopening edit
//     and a CSV line are refused on the teacher, also when her deactivation
//     commits while the edit is judged;
//   - each refusal is a sentence in English, Hindi and Bhoti;
//   - an entity's notices come back translated after a save, and a failing
//     notice never fails the save.
//
// Tests pass with and without RTT auto-enrolment (_post/024): the RTT rows of
// active teachers are found or made, never inserted twice, and the other
// teachers are inactive.
//
// Executed: the real grid create/update actions and the CSV import as a
// signed-in administrator, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { Client } from "pg";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, redirectOf, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { request } from "./_ui.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const actions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");

const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const LOCALES = ["en", "hi", "bo"] as const;

const msg = (locale: (typeof LOCALES)[number], key: string): string => {
  const v = `adminData.${key}`.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${key} is not a message`);
  return v as string;
};

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string>; notices?: string[] };

const create = async (values: Record<string, string>): Promise<State> =>
  (await (await actions()).createRowAction(undefined, form({ entitySlug: "programme-enrolments", ...values }))) as State;

/** A grid edit of a stored enrolment: the form posts back every field, with `change` applied. */
async function edit(f: Fixture, id: string, change: Record<string, string>): Promise<State> {
  const r = (
    await f.c.query(
      `SELECT programme_id, cohort_id, teacher_id, ascend_participant_id, status, enrolled_on::text AS enrolled_on,
              ended_on::text AS ended_on, status_reason, source
         FROM programme_enrolments WHERE id = $1`,
      [id],
    )
  ).rows[0];
  const values = {
    programmeId: r.programme_id,
    cohortId: r.cohort_id,
    teacherId: r.teacher_id ?? "",
    ascendParticipantId: r.ascend_participant_id ?? "",
    status: r.status,
    enrolledOn: r.enrolled_on,
    endedOn: r.ended_on ?? "",
    statusReason: r.status_reason ?? "",
    source: r.source,
    ...change,
  };
  return (await (await actions()).updateRowAction(undefined, form({ entitySlug: "programme-enrolments", rowId: id, ...values }))) as State;
}

const statusOf = async (f: Fixture, id: string): Promise<{ status: string; status_reason: string | null }> =>
  (await f.c.query(`SELECT status, status_reason FROM programme_enrolments WHERE id = $1`, [id])).rows[0];

type World = {
  f: Fixture;
  t: string;
  admin: string;
  other: string;
  ownTeacher: string;
  ownTeacherName: string;
  ownParticipant: string;
  ownRtt: string;
  participant: string;
  inactive: string;
  inactiveName: string;
  prog: string;
  progCode: string;
  cohort: string;
  cohortCode: string;
};

async function world(f: Fixture, t: string): Promise<World> {
  const code = t.replace(/[^a-z0-9]/gi, "").slice(-10).toUpperCase();
  const district = await f.row("districts", { name: `D ${t}`, code: `D${code}` });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `S${code}`.slice(0, 16) });
  const admin = await f.user("programme_admin", "pa");
  const other = await f.user("super_admin", "sa");
  // The administrator is also a teacher and an ASCEND participant: the same login.
  const ownTeacherName = `Tenzin ${t}`;
  const ownTeacher = await f.row("teachers", { school_id: school, full_name: ownTeacherName, user_id: admin });
  const ownParticipant = await f.row("ascend_participants", { full_name: `Angmo ${t}`, institution_kind: "na", user_id: admin });
  const participant = await f.row("ascend_participants", { full_name: `Dolma ${t}`, institution_kind: "na" });
  const inactiveName = `Stanzin ${t}`;
  const inactive = await f.row("teachers", { school_id: school, full_name: inactiveName, active: false });
  const progCode = `X${code}`;
  const prog = await f.row("programmes", { code: progCode, name: `Other ${t}`, workflow: "tracking" });
  const cohortCode = `C${code}`;
  const cohort = await f.row("cohorts", { programme_id: prog, code: cohortCode, label: `Other cohort ${t}` });
  // Enrolments go before the people and cohorts they hang off.
  f.defer(`DELETE FROM programme_enrolments WHERE teacher_id = ANY($1::uuid[])`, [[ownTeacher, inactive]]);
  f.defer(`DELETE FROM programme_enrolments WHERE ascend_participant_id = ANY($1::uuid[])`, [[ownParticipant, participant]]);
  // Her RTT enrolment: the automatic one where the database makes it, else one made here.
  const found = (await f.c.query(`SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND cohort_id = $2`, [ownTeacher, RTT_ALL])).rows[0];
  const ownRtt =
    found?.id ??
    (
      await f.c.query(
        `INSERT INTO programme_enrolments (programme_id, cohort_id, teacher_id, status) VALUES ($1, $2, $3, 'active') RETURNING id`,
        [RTT, RTT_ALL, ownTeacher],
      )
    ).rows[0].id;
  return {
    f, t, admin, other, ownTeacher, ownTeacherName, ownParticipant, ownRtt, participant, inactive, inactiveName, prog, progCode, cohort, cohortCode,
  };
}

test("AP-J: an administrator never sets her own enrolment's status, in the grid or a CSV; another administrator does", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("er-own");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      signIn({ id: w.admin, role: "programme_admin" });

      // Enrolling herself as active stays allowed (ASCEND: no automatic row).
      const joined = await create({ programmeId: w.prog, cohortId: w.cohort, ascendParticipantId: w.ownParticipant, status: "active" });
      assert.equal(joined.ok, true, JSON.stringify(joined));
      const ownAscend = (await c.query(`SELECT id FROM programme_enrolments WHERE ascend_participant_id = $1`, [w.ownParticipant])).rows[0].id;
      await c.query(`UPDATE programme_enrolments SET status = 'paused' WHERE id = $1`, [ownAscend]);

      for (const locale of LOCALES) {
        request.locale = locale;
        const own = msg(locale, "validation.enrolmentOwnStatus");
        // Her RTT enrolment, as the teacher: completed with a reason, refused on Status.
        const done = await edit(f, w.ownRtt, { status: "completed", endedOn: "2026-10-20", statusReason: `finished ${locale}` });
        assert.equal(done.ok, false, JSON.stringify(done));
        assert.equal(done.fieldErrors?.status, own, `${locale}: ${JSON.stringify(done)}`);
        // Her ASCEND enrolment, as the participant: paused to withdrawn, refused.
        const left = await edit(f, ownAscend, { status: "withdrawn", endedOn: "2026-10-20", statusReason: `left ${locale}` });
        assert.equal(left.fieldErrors?.status, own, `${locale}: ${JSON.stringify(left)}`);
        // A new enrolment of her own as an outcome, refused.
        const made = await create({
          programmeId: w.prog, cohortId: w.cohort, ascendParticipantId: w.ownParticipant, status: "completed", endedOn: "2026-10-20", statusReason: "done",
        });
        assert.equal(made.fieldErrors?.status, own, `${locale}: ${JSON.stringify(made)}`);
        // A CSV doing the same is refused per line.
        const file = ["id,status,endedOn,statusReason", `${w.ownRtt},completed,2026-10-20,finished`, `${ownAscend},withdrawn,2026-10-20,left`].join("\n");
        const r = await importCsv("programme-enrolments", file);
        assert.equal(r.inserted + r.updated, 0, `${locale}: ${JSON.stringify(r)}`);
        assert.deepEqual(r.errors.map((e) => e.row), [2, 3], `${locale}: ${JSON.stringify(r.errors)}`);
        for (const e of r.errors) assert.equal(e.message, `status: ${own}`, `${locale}: ${JSON.stringify(e)}`);
        if (locale !== "en") assert.notEqual(own, msg("en", "validation.enrolmentOwnStatus"), `${locale}: English leaked`);
      }
      request.locale = "en";
      assert.equal((await statusOf(f, w.ownRtt)).status, "active", "her RTT status is untouched");
      assert.equal((await statusOf(f, ownAscend)).status, "paused", "her ASCEND status is untouched");
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM programme_enrolments WHERE ascend_participant_id = $1`, [w.ownParticipant])).rows[0].n, 1);

      // An edit of her own that leaves the status alone is not refused.
      const note = await edit(f, ownAscend, { statusReason: "on leave" });
      assert.equal(note.ok, true, JSON.stringify(note));

      // Another administrator moves it, and the change is hers in the audit.
      signIn({ id: w.other, role: "super_admin" });
      const moved = await edit(f, ownAscend, { status: "withdrawn", endedOn: "2026-10-20", statusReason: "left the school" });
      assert.equal(moved.ok, true, JSON.stringify(moved));
      const row = (await c.query(`SELECT status, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [ownAscend])).rows[0];
      assert.deepEqual([row.status, row.status_changed_by_user_id], ["withdrawn", w.other]);
      const viaCsv = await importCsv("programme-enrolments", ["id,status,endedOn,statusReason", `${w.ownRtt},paused,,on leave`].join("\n"));
      assert.equal(viaCsv.updated, 1, JSON.stringify(viaCsv));
      assert.equal((await statusOf(f, w.ownRtt)).status, "paused");
    } finally {
      await f.cleanup();
    }
  });
});

test("AP-J: moving an enrolment into or out of an outcome needs a reason typed for that change, in the grid and a CSV", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("er-why");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const id = await f.row("programme_enrolments", {
        programme_id: w.prog, cohort_id: w.cohort, ascend_participant_id: w.participant, status: "active", status_reason: "joined late",
      });
      signIn({ id: w.admin, role: "programme_admin" });

      for (const locale of LOCALES) {
        request.locale = locale;
        const why = msg(locale, "validation.enrolmentOutcomeReason");
        const blank = await edit(f, id, { status: "completed", endedOn: "2026-10-20", statusReason: "" });
        assert.equal(blank.fieldErrors?.statusReason, why, `${locale}: no reason: ${JSON.stringify(blank)}`);
        const same = await edit(f, id, { status: "not_completed", endedOn: "2026-10-20" });
        assert.equal(same.fieldErrors?.statusReason, why, `${locale}: the stored reason: ${JSON.stringify(same)}`);
        // A CSV line without Reason keeps the stored one: refused the same way.
        const r = await importCsv("programme-enrolments", ["id,status,endedOn", `${id},completed,2026-10-20`].join("\n"));
        assert.equal(r.updated, 0, `${locale}: ${JSON.stringify(r)}`);
        assert.deepEqual(r.errors.map((e) => e.message), [`statusReason: ${why}`], `${locale}: ${JSON.stringify(r.errors)}`);
      }
      request.locale = "en";
      assert.deepEqual(await statusOf(f, id), { status: "active", status_reason: "joined late" });

      // A new reason: saved, and audited with the diff in the write.
      const done = await edit(f, id, { status: "completed", endedOn: "2026-10-20", statusReason: "all phases done" });
      assert.equal(done.ok, true, JSON.stringify(done));
      const audit = (
        await c.query(`SELECT user_id, metadata FROM audit_log WHERE entity_type = 'programme-enrolments' AND entity_id = $1 AND action = 'admin.row.update'`, [id])
      ).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].user_id, w.admin);
      assert.deepEqual(audit[0].metadata.changes.status, { from: "active", to: "completed" });
      assert.deepEqual(audit[0].metadata.changes.statusReason, { from: "joined late", to: "all phases done" });

      // Correcting the outcome back to active needs its own reason too.
      const back = await edit(f, id, { status: "active", endedOn: "" });
      assert.equal(back.fieldErrors?.statusReason, msg("en", "validation.enrolmentOutcomeReason"), JSON.stringify(back));
      const viaCsv = await importCsv("programme-enrolments", ["id,status,endedOn,statusReason", `${id},active,,recorded in error`].join("\n"));
      assert.equal(viaCsv.updated, 1, JSON.stringify(viaCsv));
      assert.deepEqual(await statusOf(f, id), { status: "active", status_reason: "recorded in error" });

      // A withdrawal still needs no reason.
      const out = await edit(f, id, { status: "withdrawn", endedOn: "2026-10-21", statusReason: "recorded in error" });
      assert.equal(out.ok, true, JSON.stringify(out));
    } finally {
      await f.cleanup();
    }
  });
});

test("A.9: an inactive teacher gets no open RTT enrolment from the grid or a CSV", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("er-off");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      signIn({ id: w.other, role: "super_admin" });
      const closed = await f.row("programme_enrolments", {
        programme_id: RTT, cohort_id: RTT_ALL, teacher_id: w.inactive, status: "withdrawn", ended_on: "2026-09-30", status_reason: "Teacher record deactivated",
      });

      for (const locale of LOCALES) {
        request.locale = locale;
        const off = msg(locale, "validation.enrolmentTeacherInactive");
        const added = await create({ programmeId: RTT, cohortId: RTT_ALL, teacherId: w.inactive, status: "active" });
        assert.equal(added.fieldErrors?.teacherId, off, `${locale}: ${JSON.stringify(added)}`);
        const paused = await create({ programmeId: RTT, cohortId: RTT_ALL, teacherId: w.inactive, status: "paused" });
        assert.equal(paused.fieldErrors?.teacherId, off, `${locale}: ${JSON.stringify(paused)}`);
        const reopened = await edit(f, closed, { status: "active", endedOn: "", statusReason: "back" });
        assert.equal(reopened.fieldErrors?.teacherId, off, `${locale}: ${JSON.stringify(reopened)}`);
        const r = await importCsv("programme-enrolments", ["programme,cohort,teacher", `RTT,RTT · RTT-ALL,${w.inactiveName}`].join("\n"));
        assert.equal(r.inserted, 0, `${locale}: ${JSON.stringify(r)}`);
        assert.deepEqual(r.errors.map((e) => e.message), [`teacherId: ${off}`], `${locale}: ${JSON.stringify(r.errors)}`);
      }
      request.locale = "en";
      const rows = (await c.query(`SELECT id, status FROM programme_enrolments WHERE teacher_id = $1`, [w.inactive])).rows;
      assert.deepEqual(rows, [{ id: closed, status: "withdrawn" }], "nothing opened");

      // A closed record of her is still written, and an edit that keeps it closed is not refused.
      const note = await edit(f, closed, { statusReason: "left the district" });
      assert.equal(note.ok, true, JSON.stringify(note));
      // A tracking programme is not RTT: the teacher is refused there for being a teacher, not for being inactive.
      const elsewhere = await create({ programmeId: w.prog, cohortId: w.cohort, teacherId: w.inactive, status: "active" });
      assert.match(elsewhere.fieldErrors?.teacherId ?? "", new RegExp(`${w.progCode} enrols ASCEND participants`), JSON.stringify(elsewhere));
    } finally {
      await f.cleanup();
    }
  });
});

test("an entity's notices come back translated after a grid save, and a failing notice never fails the save", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("er-note");
    const f = fixture(c, t);
    const entity = ADMIN_ENTITIES["programme-enrolments"]!;
    try {
      const w = await world(f, t);
      signIn({ id: w.other, role: "super_admin" });
      const seen: Array<Record<string, unknown>> = [];
      entity.notices = async (_db, row) => {
        seen.push(row);
        return [{ key: "validation.enrolmentTeacherInactive" }];
      };
      request.locale = "hi";
      const made = await create({ programmeId: w.prog, cohortId: w.cohort, ascendParticipantId: w.participant, status: "active" });
      assert.equal(made.ok, true, JSON.stringify(made));
      assert.deepEqual(made.notices, [msg("hi", "validation.enrolmentTeacherInactive")]);
      assert.equal(seen[0]?.ascendParticipantId, w.participant, "the notice reads the row saved");
      const id = (await c.query(`SELECT id FROM programme_enrolments WHERE ascend_participant_id = $1`, [w.participant])).rows[0].id;

      entity.notices = async () => {
        throw new Error("notice read failed");
      };
      const edited = await edit(f, id, { statusReason: "a note" });
      assert.deepEqual(edited, { ok: true }, JSON.stringify(edited));
      assert.equal((await statusOf(f, id)).status_reason, "a note", "the save stands");

      entity.notices = async () => [];
      const quiet = await edit(f, id, { statusReason: "another note" });
      assert.deepEqual(quiet, { ok: true }, JSON.stringify(quiet));
    } finally {
      delete entity.notices;
      request.locale = "en";
      await f.cleanup();
    }
  });
});

/** Waits, up to five seconds, for another session to queue on a lock in a query matching `like`. */
async function lockWaiter(c: Client, like: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    const { rows } = await c.query(
      `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1 LIMIT 1`,
      [like],
    );
    if (rows.length) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("AP-J: her own closed enrolment is neither moved to another programme or cohort nor deleted by her", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("er-move");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const code = t.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase();
      const sameProg = await f.row("cohorts", { programme_id: w.prog, code: `B${code}`, label: `Second cohort ${t}` });
      const prog2 = await f.row("programmes", { code: `Y${code}`, name: `Another ${t}`, workflow: "tracking" });
      const cohort2 = await f.row("cohorts", { programme_id: prog2, code: `E${code}`, label: `Another cohort ${t}` });
      f.defer(`DELETE FROM programme_enrolments WHERE programme_id = ANY($1::uuid[])`, [[w.prog, prog2]]);
      // Her outcome, recorded by another administrator.
      const done = await f.row("programme_enrolments", {
        programme_id: w.prog, cohort_id: w.cohort, ascend_participant_id: w.ownParticipant, status: "completed", ended_on: "2026-10-20", status_reason: "all phases done",
      });
      signIn({ id: w.admin, role: "programme_admin" });

      for (const locale of LOCALES) {
        request.locale = locale;
        const own = msg(locale, "validation.enrolmentOwnStatus");
        const moved = await edit(f, done, { programmeId: prog2, cohortId: cohort2 });
        assert.equal(moved.fieldErrors?.status, own, `${locale}: another programme: ${JSON.stringify(moved)}`);
        const recohorted = await edit(f, done, { cohortId: sameProg });
        assert.equal(recohorted.fieldErrors?.status, own, `${locale}: another cohort: ${JSON.stringify(recohorted)}`);
        const r = await importCsv("programme-enrolments", ["id,programmeId,cohortId", `${done},${prog2},${cohort2}`].join("\n"));
        assert.equal(r.updated, 0, `${locale}: ${JSON.stringify(r)}`);
        assert.deepEqual(r.errors.map((e) => e.message), [`status: ${own}`], `${locale}: ${JSON.stringify(r.errors)}`);
      }
      request.locale = "en";

      // Nor deleted by her, one row or in bulk.
      const location = await redirectOf((await actions()).deleteRowAction(form({ entitySlug: "programme-enrolments", rowId: done })));
      assert.match(location ?? "", /error=locked/, String(location));
      const bulk = form({ entitySlug: "programme-enrolments" });
      bulk.append("rowIds", done);
      assert.match((await redirectOf((await actions()).bulkDeleteAction(bulk))) ?? "", /error=locked/);
      const row = (await c.query(`SELECT programme_id, cohort_id, status FROM programme_enrolments WHERE id = $1`, [done])).rows[0];
      assert.deepEqual(row, { programme_id: w.prog, cohort_id: w.cohort, status: "completed" }, "her outcome stands where it was recorded");

      // An open enrolment of her own she may still delete; another administrator moves the closed one.
      const joined = await create({ programmeId: prog2, cohortId: cohort2, ascendParticipantId: w.ownParticipant, status: "active" });
      assert.equal(joined.ok, true, JSON.stringify(joined));
      const open = (await c.query(`SELECT id FROM programme_enrolments WHERE ascend_participant_id = $1 AND programme_id = $2`, [w.ownParticipant, prog2])).rows[0].id;
      await redirectOf((await actions()).deleteRowAction(form({ entitySlug: "programme-enrolments", rowId: open })));
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM programme_enrolments WHERE id = $1`, [open])).rows[0].n, 0);
      signIn({ id: w.other, role: "super_admin" });
      const byOther = await edit(f, done, { cohortId: sameProg });
      assert.equal(byOther.ok, true, JSON.stringify(byOther));
    } finally {
      await f.cleanup();
    }
  });
});

test("AP-J: a CSV line is judged again against the row it locks, so a status changed since the file was read is not overwritten", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("er-race");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      signIn({ id: w.admin, role: "programme_admin" });
      await withClient(async (other) => {
        // Another administrator records her outcome, and has not committed yet.
        await other.query("BEGIN");
        await other.query(
          `UPDATE programme_enrolments SET status = 'not_completed', ended_on = '2026-10-20', status_reason = 'left' WHERE id = $1`,
          [w.ownRtt],
        );
        // Her file still says active, as the row read before her import's transaction.
        const pending = importCsv("programme-enrolments", ["id,status,endedOn", `${w.ownRtt},active,`].join("\n"));
        await lockWaiter(c, "%programme_enrolments%for update%");
        await other.query("COMMIT");
        const r = await pending;
        assert.equal(r.updated, 0, JSON.stringify(r));
        assert.ok(r.errors[0]?.message.includes(`status: ${msg("en", "validation.enrolmentOwnStatus")}`), JSON.stringify(r.errors));
      });
      assert.equal((await statusOf(f, w.ownRtt)).status, "not_completed", "the outcome another administrator recorded stands");
    } finally {
      await f.cleanup();
    }
  });
});

test("A.9: a reopening edit waits for a deactivation of the teacher under way, and is refused once it commits", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("er-lock");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const school = (await c.query(`SELECT school_id FROM teachers WHERE id = $1`, [w.inactive])).rows[0].school_id;
      const teacher = await f.row("teachers", { school_id: school, full_name: `Padma ${t}` });
      f.defer(`DELETE FROM programme_enrolments WHERE teacher_id = $1`, [teacher]);
      // Her RTT row, found or made, and closed.
      const found = (await c.query(`SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND cohort_id = $2`, [teacher, RTT_ALL])).rows[0];
      const id =
        found?.id ??
        (
          await c.query(
            `INSERT INTO programme_enrolments (programme_id, cohort_id, teacher_id, status) VALUES ($1, $2, $3, 'active') RETURNING id`,
            [RTT, RTT_ALL, teacher],
          )
        ).rows[0].id;
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = '2026-09-30' WHERE id = $1`, [id]);
      signIn({ id: w.other, role: "super_admin" });
      await withClient(async (other) => {
        await other.query("BEGIN");
        await other.query(`UPDATE teachers SET active = false WHERE id = $1`, [teacher]);
        const pending = edit(f, id, { status: "active", endedOn: "", statusReason: "back" });
        await lockWaiter(c, "%teachers%for share%");
        await other.query("COMMIT");
        const r = await pending;
        assert.equal(r.fieldErrors?.teacherId, msg("en", "validation.enrolmentTeacherInactive"), JSON.stringify(r));
      });
      assert.equal((await statusOf(f, id)).status, "withdrawn", "nothing reopened");
    } finally {
      await f.cleanup();
    }
  });
});
