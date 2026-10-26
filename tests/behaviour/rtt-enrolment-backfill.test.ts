// RTT auto-enrolment (spec 172 AP-A, _post/024): the backfill, the teacher
// trigger and the delete guard, against a production-shaped world.
//
// The backfill is global and locks teachers and programme_enrolments, so the
// tests that call it run inside ONE transaction that is rolled back: nothing
// it writes is ever seen by the files running beside this one. The
// pre-release world is written with triggers and foreign-key checks off
// (session_replication_role = replica), as that database had no enrolment
// trigger; ids the evidence rule does not follow (schools, sessions, packages,
// files) are made up. Only the grid delete commits, through the fixture.

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { actAs, fixture, form, redirectOf } from "./_admin-fixture.js";
import { RTT_EVIDENCE_SQL } from "../../packages/db/scripts/rtt-evidence-sql.ts";
import { RTT_REASON_DEACTIVATED, RTT_REASON_INACTIVE_AT_BACKFILL } from "../../apps/web/src/lib/programmes/rtt-enrolment.ts";

const skip = needsDatabase();
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const MIGRATION = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "packages/db/src/migrations/_post/024_rtt_enrolment.sql");

type Enrolment = { id: string; teacher_id: string; status: string; source: string; cohort_id: string; enrolled_on: string; ended_on: string | null; status_reason: string | null; status_changed_by_user_id: string | null };
const enrolmentsOf = async (c: Client, teacherIds: string[]): Promise<Enrolment[]> =>
  (
    await c.query(
      `SELECT id, teacher_id, status, source, cohort_id, enrolled_on::text, ended_on::text, status_reason, status_changed_by_user_id
         FROM programme_enrolments WHERE programme_id = $1 AND teacher_id = ANY($2::uuid[]) ORDER BY created_at`,
      [RTT, teacherIds],
    )
  ).rows;
const istToday = async (c: Client) => (await c.query(`SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date)::text AS d`)).rows[0].d as string;
const place = async (c: Client, t: string) => {
  const one = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].id as string;
  const d = await one(`INSERT INTO districts (name, code) VALUES ($1, $2) RETURNING id`, [`D ${t}`, t.slice(-12)]);
  const z = await one(`INSERT INTO zones (district_id, name) VALUES ($1, 'z') RETURNING id`, [d]);
  return one(`INSERT INTO schools (zone_id, name, code) VALUES ($1, 's', $2) RETURNING id`, [z, t.slice(-12)]);
};

test("the evidence rule is the same text in catalog-check's module and in _post/024", () => {
  assert.ok(readFileSync(MIGRATION, "utf8").replace(/\r\n/g, "\n").includes(RTT_EVIDENCE_SQL.replace(/\r\n/g, "\n")));
});

test("the backfill enrols every active teacher once, records real RTT takers who left, and invents nothing", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("rtt-backfill");
    const q = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows;
    const school = randomUUID();
    const teacher: Record<string, string> = {};
    const login: Record<string, string> = {};
    // created_at 20:00 UTC is the next day in IST.
    const add = async (key: string, active: boolean, opts: { login?: boolean; updated?: string } = {}) => {
      if (opts.login) login[key] = randomUUID();
      teacher[key] = (
        await q(
        `INSERT INTO teachers (school_id, full_name, active, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, '2024-06-30T20:00:00Z', $5) RETURNING id`,
          [school, `${key} ${t}`, active, login[key] ?? null, opts.updated ?? "2025-03-01T08:00:00Z"],
        )
      )[0].id;
      return teacher[key]!;
    };
    const handMade = (who: string, status: string, endedOn: string | null, reason: string | null) =>
      q(
        `INSERT INTO programme_enrolments (programme_id, cohort_id, teacher_id, status, enrolled_on, ended_on, status_reason, source)
         VALUES ($1, $2, $3, $4, '2025-01-10', $5, $6, 'manual')`,
        [RTT, RTT_ALL, who, status, endedOn, reason],
      );
    const quiz = async (rtt: boolean) =>
      (
        await q(`INSERT INTO quizzes (slug, title, rtt_subject_id, subject_id) VALUES ($1, 'q', $2, $3) RETURNING id`, [
          `q-${randomUUID()}`,
          rtt ? randomUUID() : null,
          rtt ? null : randomUUID(),
        ])
      )[0].id as string;
    const mark = (who: string, status: string) =>
      q(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status) VALUES ($1, $2, $3)`, [randomUUID(), who, status]);
    const video = (key: string, context: string, quarter: number | null = null) =>
      q(`INSERT INTO video_submissions (file_id, source, context_type, context_quarter, submitted_by_user_id) VALUES ($1, 'direct', $2, $3, $4)`, [
        randomUUID(),
        context,
        quarter,
        login[key],
      ]);

    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL session_replication_role = replica");
      await add("activeLogin", true, { login: true });
      await add("activeNoLogin", true);
      await handMade(await add("activeHandWithdrawn", true), "withdrawn", "2025-02-01", "Moved to another district");
      await handMade(await add("activeCompleted", true), "completed", "2025-02-01", null);
      // Inactive, with each kind of real RTT record.
      await mark(await add("present", false), "present");
      // Updated before she was created (an old import): the withdrawn row still ends no earlier than it starts.
      await q(`INSERT INTO observation_cycles (code, teacher_id, kind) VALUES ($1, $2, 'baseline')`, [
        `OBS-${t}`,
        await add("cycle", false, { updated: "2024-01-01T00:00:00Z" }),
      ]);
      await q(`INSERT INTO sessions (school_id, class_id, subject_id, teacher_id, scheduled_date) VALUES ($1, $2, $3, $4, '2025-01-15')`, [
        school,
        randomUUID(),
        randomUUID(),
        await add("classroomSession", false),
      ]);
      await q(`INSERT INTO course_outlines (subject_id, grade, term, name, owner_teacher_id) VALUES ($1, 3, 1, 'plan', $2)`, [randomUUID(), await add("plan", false)]);
      await q(`INSERT INTO assessments (teacher_id, class_id, subject_id, title, max_marks) VALUES ($1, $2, $3, 'test', 10)`, [
        await add("assessment", false),
        randomUUID(),
        randomUUID(),
      ]);
      await add("lessonTick", false, { login: true });
      await q(`INSERT INTO rtt_progress (user_id, rtt_lesson_id) VALUES ($1, $2)`, [login.lessonTick, randomUUID()]);
      await add("rttQuiz", false, { login: true });
      await q(`INSERT INTO quiz_attempts (quiz_id, user_id) VALUES ($1, $2)`, [await quiz(true), login.rttQuiz]);
      await add("scorm", false, { login: true });
      await q(`INSERT INTO scorm_attempts (package_id, user_id) VALUES ($1, $2)`, [randomUUID(), login.scorm]);
      await add("teachBack", false, { login: true });
      await video("teachBack", "teach_back");
      // Inactive, with records that are not RTT evidence.
      const absentOnly = await add("absentOnly", false);
      await mark(absentOnly, "absent");
      await mark(absentOnly, "excused");
      await add("curriculumQuiz", false, { login: true });
      await q(`INSERT INTO quiz_attempts (quiz_id, user_id) VALUES ($1, $2)`, [await quiz(false), login.curriculumQuiz]);
      await add("menteeOnly", false, { login: true });
      await video("menteeOnly", "mentee_quarterly", 1);
      await q(`INSERT INTO mentor_pairings (mentor_id, teacher_id) VALUES ($1, $2)`, [randomUUID(), await add("pairingOnly", false)]);
      await add("nothing", false);
      await handMade(await add("inactiveOpen", false), "active", null, null);
      // Opened by an admin, who is not the one who closes it.
      await q(`UPDATE programme_enrolments SET status_changed_by_user_id = $2 WHERE teacher_id = $1`, [teacher.inactiveOpen, randomUUID()]);
      await c.query("SET LOCAL session_replication_role = origin");

      const ids = Object.values(teacher);
      const teachersBefore = await q(`SELECT id, active, updated_at FROM teachers WHERE id = ANY($1::uuid[]) ORDER BY id`, [ids]);
      const agreement = await q(
        `SELECT t.id, public.teacher_has_rtt_evidence(t.id) AS fn, ${RTT_EVIDENCE_SQL} AS ts FROM teachers t WHERE t.id = ANY($1::uuid[])`,
        [ids],
      );
      const [first] = await q(`SELECT * FROM public.rtt_enrolment_backfill()`);
      const [second] = await q(`SELECT * FROM public.rtt_enrolment_backfill()`);
      const after = await enrolmentsOf(c, ids);
      const teachersAfter = await q(`SELECT id, active, updated_at FROM teachers WHERE id = ANY($1::uuid[]) ORDER BY id`, [ids]);
      const today = await istToday(c);
      await c.query("ROLLBACK");

      const keyOf = new Map(Object.entries(teacher).map(([k, v]) => [v, k]));
      const outcome = Object.fromEntries(Object.keys(teacher).map((k) => [k, [] as string[]]));
      for (const e of after) {
        outcome[keyOf.get(e.teacher_id)!]!.push(`${e.status} ${e.source} ${e.cohort_id === RTT_ALL ? "RTT-ALL" : e.cohort_id} ${e.enrolled_on}..${e.ended_on ?? ""} ${e.status_reason ?? ""}`.trim());
      }
      const withdrawn = (ended = "2025-03-01") => [`withdrawn backfill RTT-ALL 2024-07-01..${ended} ${RTT_REASON_INACTIVE_AT_BACKFILL}`];
      assert.deepEqual(outcome, {
        activeLogin: ["active backfill RTT-ALL 2024-07-01.."],
        activeNoLogin: ["active backfill RTT-ALL 2024-07-01.."],
        // An admin's earlier decision stands.
        activeHandWithdrawn: ["withdrawn manual RTT-ALL 2025-01-10..2025-02-01 Moved to another district"],
        activeCompleted: ["completed manual RTT-ALL 2025-01-10..2025-02-01"],
        present: withdrawn(),
        cycle: withdrawn("2024-07-01"),
        classroomSession: withdrawn(),
        plan: withdrawn(),
        assessment: withdrawn(),
        lessonTick: withdrawn(),
        rttQuiz: withdrawn(),
        scorm: withdrawn(),
        teachBack: withdrawn(),
        absentOnly: [],
        curriculumQuiz: [],
        menteeOnly: [],
        pairingOnly: [],
        nothing: [],
        inactiveOpen: [`withdrawn manual RTT-ALL 2025-01-10..${today} ${RTT_REASON_DEACTIVATED}`],
      });
      assert.equal(after.find((e) => e.teacher_id === teacher.inactiveOpen)!.status_changed_by_user_id, null, "the backfill closed it, not her admin");
      assert.deepEqual(teachersAfter, teachersBefore, "the backfill never writes a teachers row");

      // Global figures: other files' committed teachers count too, so ours are a floor.
      assert.ok(Number(first.closed) >= 1 && Number(first.enrolled) >= 2 && Number(first.withdrawn) >= 9, JSON.stringify(first));
      assert.ok(Number(first.left_out) >= 5, JSON.stringify(first));
      // The tables stay locked between the two calls, so the second is exact.
      assert.deepEqual(
        { closed: Number(second.closed), enrolled: Number(second.enrolled), withdrawn: Number(second.withdrawn), left_out: Number(second.left_out) },
        { closed: 0, enrolled: 0, withdrawn: 0, left_out: Number(first.left_out) },
      );

      const evidence = ["present", "cycle", "classroomSession", "plan", "assessment", "lessonTick", "rttQuiz", "scorm", "teachBack"];
      for (const r of agreement) {
        const k = keyOf.get(r.id)!;
        assert.equal(r.ts, r.fn, `${k}: rtt-evidence-sql.ts and teacher_has_rtt_evidence disagree`);
        assert.equal(r.fn, evidence.includes(k), `${k}: evidence`);
      }
    } catch (err) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw err;
    }
  });
});

test("a teacher inserted active is enrolled by the actor; one inserted inactive is not", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("rtt-auto");
    await c.query("BEGIN");
    try {
      const school = await place(c, t);
      const actor = randomUUID();
      await c.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'pa', 'programme_admin')`, [actor, `pa.${t}@example.test`]);
      await c.query(`SELECT set_config('app.actor_id', $1, true)`, [actor]);
      const ins = async (active: boolean) =>
        (await c.query(`INSERT INTO teachers (school_id, full_name, active) VALUES ($1, $2, $3) RETURNING id`, [school, `T ${t}`, active])).rows[0].id as string;
      const on = await ins(true);
      const off = await ins(false);
      const rows = await enrolmentsOf(c, [on, off]);
      const today = await istToday(c);
      await c.query("ROLLBACK");
      assert.equal(rows.length, 1);
      assert.deepEqual(
        { ...rows[0], id: undefined },
        { id: undefined, teacher_id: on, status: "active", source: "auto", cohort_id: RTT_ALL, enrolled_on: today, ended_on: null, status_reason: null, status_changed_by_user_id: actor },
      );
    } catch (err) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw err;
    }
  });
});

test("deactivating withdraws her enrolment and reactivating reopens the same row, unless an admin closed it", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("rtt-toggle");
    await c.query("BEGIN");
    try {
      const school = await place(c, t);
      const actor = randomUUID();
      await c.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'pa', 'programme_admin')`, [actor, `pa.${t}@example.test`]);
      await c.query(`SELECT set_config('app.actor_id', $1, true)`, [actor]);
      const ins = async (active: boolean) =>
        (await c.query(`INSERT INTO teachers (school_id, full_name, active) VALUES ($1, $2, $3) RETURNING id`, [school, `T ${t}`, active])).rows[0].id as string;
      const setActive = (id: string, active: boolean) => c.query(`UPDATE teachers SET active = $2 WHERE id = $1`, [id, active]);
      const today = await istToday(c);

      const dolma = await ins(true);
      const [auto] = await enrolmentsOf(c, [dolma]);
      // An attempt recorded under it, to be found under it again once she is back.
      const task = (await c.query(`INSERT INTO assignments (programme_id, title) VALUES ($1, $2) RETURNING id`, [RTT, `Task ${t}`])).rows[0].id;
      const attempt = (
        await c.query(
          `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, status, body, submitted_at)
           VALUES ($1, $2, $3, 'submitted', 'My plan', now()) RETURNING id`,
          [task, RTT, auto!.id],
        )
      ).rows[0].id;
      await c.query(`UPDATE teachers SET full_name = full_name || ' renamed' WHERE id = $1`, [dolma]);
      assert.deepEqual(await enrolmentsOf(c, [dolma]), [auto], "an edit that keeps her active changes nothing");
      await setActive(dolma, false);
      const [closed] = await enrolmentsOf(c, [dolma]);
      assert.deepEqual(
        { status: closed!.status, ended_on: closed!.ended_on, reason: closed!.status_reason, by: closed!.status_changed_by_user_id },
        { status: "withdrawn", ended_on: today, reason: RTT_REASON_DEACTIVATED, by: actor },
      );
      await setActive(dolma, true);
      const reopened = await enrolmentsOf(c, [dolma]);
      assert.equal(reopened.length, 1);
      assert.equal(reopened[0]!.id, auto!.id, "the same enrolment, with everything recorded under it");
      assert.deepEqual([reopened[0]!.status, reopened[0]!.ended_on, reopened[0]!.status_reason], ["active", null, "Teacher record reactivated"]);
      assert.deepEqual(
        (await c.query(`SELECT enrolment_id, status, body FROM assignment_submissions WHERE id = $1`, [attempt])).rows,
        [{ enrolment_id: auto!.id, status: "submitted", body: "My plan" }],
        "her attempt is intact",
      );

      // An admin withdrew her by hand: deactivating and reactivating leaves that decision alone.
      const sonam = await ins(true);
      await c.query(
        `UPDATE programme_enrolments SET status = 'withdrawn', ended_on = $2, status_reason = 'Moved away' WHERE teacher_id = $1`,
        [sonam, today],
      );
      await setActive(sonam, false);
      await setActive(sonam, true);
      assert.deepEqual(
        (await enrolmentsOf(c, [sonam])).map((e) => [e.status, e.status_reason]),
        [["withdrawn", "Moved away"]],
      );

      // Inserted inactive, so no enrolment; activated later, she gets one.
      const kunzes = await ins(false);
      assert.deepEqual(await enrolmentsOf(c, [kunzes]), []);
      await setActive(kunzes, true);
      assert.deepEqual((await enrolmentsOf(c, [kunzes])).map((e) => [e.status, e.source]), [["active", "auto"]]);
      await c.query("ROLLBACK");
    } catch (err) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw err;
    }
  });
});

test("a teacher delete drops only an untouched automatic enrolment; a completion or record refuses it in words", { skip }, async () => {
  const { deleteRowAction } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
  await withClient(async (c) => {
    const t = tag("rtt-delete");
    const f = fixture(c, t);
    try {
      const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
      const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
      const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: t.slice(-12) });
      const teacher = (name: string) => f.row("teachers", { school_id: school, full_name: `${name} ${t}` });
      const enrolment = async (id: string) => (await enrolmentsOf(c, [id]))[0]!.id;
      const plain = await teacher("Plain");
      const completedCycle = await teacher("Cycle");
      await f.row("enrolment_completions", {
        enrolment_id: await enrolment(completedCycle),
        programme_id: RTT,
        method: "admin",
        closed_enrolment: false,
        reason: "RTT cycle 1 attended",
      });
      const completed = await teacher("Completed");
      await c.query(`UPDATE programme_enrolments SET status = 'completed', ended_on = '2025-03-01' WHERE teacher_id = $1`, [completed]);
      const attempted = await teacher("Attempt");
      const task = await f.row("assignments", { programme_id: RTT, title: `Task ${t}` });
      await f.row("assignment_submissions", { assignment_id: task, programme_id: RTT, enrolment_id: await enrolment(attempted) });
      // Closed by the system (deactivated, or inactive at the backfill): still untouched.
      const left = await teacher("Left");
      await c.query(`UPDATE teachers SET active = false WHERE id = $1`, [left]);
      const backfilled = await teacher("Backfilled");
      await c.query(`UPDATE teachers SET active = false WHERE id = $1`, [backfilled]);
      await c.query(`UPDATE programme_enrolments SET source = 'backfill', status_reason = $2 WHERE teacher_id = $1`, [
        backfilled,
        RTT_REASON_INACTIVE_AT_BACKFILL,
      ]);
      // An admin made or moved it: hers to undo, not the system's.
      const manual = await teacher("Manual");
      await c.query(`UPDATE programme_enrolments SET source = 'manual' WHERE teacher_id = $1`, [manual]);
      const paused = await teacher("Paused");
      await c.query(`UPDATE programme_enrolments SET status = 'paused', status_reason = 'On leave' WHERE teacher_id = $1`, [paused]);

      actAs(await f.user("programme_admin", "pa"), "programme_admin");
      const del = async (rowId: string) => {
        const where = await redirectOf(deleteRowAction(form({ entitySlug: "teachers", rowId })));
        const params = new URL(where ?? "/", "http://x").searchParams;
        return `${params.get("error")} ${params.get("ref")}`;
      };
      for (const gone of [plain, left, backfilled]) {
        await del(gone);
        assert.deepEqual((await c.query(`SELECT id FROM teachers WHERE id = $1`, [gone])).rows, []);
        assert.deepEqual(await enrolmentsOf(c, [gone]), [], "her untouched automatic enrolment went with her");
      }
      for (const kept of [completedCycle, completed, attempted, manual, paused]) {
        assert.equal(await del(kept), "still_referenced programme_enrolments");
        assert.equal((await enrolmentsOf(c, [kept])).length, 1);
      }
    } finally {
      // Draft attempts and completions go first; the fixture then removes the enrolments before the teachers.
      await f.cleanup();
    }
  });
});

test("a phase record written while her teacher is deleted keeps the enrolment, and the delete is refused", { skip }, async () => {
  await withClient(async (a) =>
    withClient(async (b) => {
      const t = tag("rtt-delete-race");
      const f = fixture(a, t);
      try {
        const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
        const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
        const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: t.slice(-12) });
        const phase = await f.row("phases", { label: `P ${t}`.slice(0, 24), sequence: 2_000_000 + randomInt(1_000_000_000) });
        const teacher = await f.row("teachers", { school_id: school, full_name: `T ${t}` });
        const [auto] = await enrolmentsOf(a, [teacher]);
        f.defer(`DELETE FROM enrolment_phases WHERE enrolment_id = $1`, [auto!.id]);
        const bPid = (await b.query(`SELECT pg_backend_pid() AS p`)).rows[0].p as number;

        // A records her phase; her foreign key holds the enrolment while the teacher delete runs.
        await a.query("BEGIN");
        await a.query(`INSERT INTO enrolment_phases (enrolment_id, programme_id, phase_id, status) VALUES ($1, $2, $3, 'in_progress')`, [
          auto!.id,
          RTT,
          phase,
        ]);
        await b.query("BEGIN");
        const del = b.query(`DELETE FROM teachers WHERE id = $1`, [teacher]).then(
          () => "deleted",
          (e: { constraint?: string }) => e.constraint ?? String(e),
        );
        let waiting = false;
        for (let i = 0; i < 100 && !waiting; i++) {
          waiting = (await a.query(`SELECT count(*)::int AS n FROM pg_locks WHERE pid = $1 AND NOT granted`, [bPid])).rows[0].n > 0;
          if (!waiting) await new Promise((r) => setTimeout(r, 50));
        }
        assert.ok(waiting, "the delete waits for the phase record");
        await a.query("COMMIT");
        assert.equal(await del, "programme_enrolments_teacher_id_teachers_id_fk");
        await b.query("ROLLBACK");
        assert.equal((await a.query(`SELECT count(*)::int AS n FROM enrolment_phases WHERE enrolment_id = $1`, [auto!.id])).rows[0].n, 1);
      } finally {
        await a.query("ROLLBACK").catch(() => undefined);
        await b.query("ROLLBACK").catch(() => undefined);
        await f.cleanup();
      }
    }),
  );
});

test("a teacher written while the backfill holds its lock waits, then is enrolled once", { skip }, async () => {
  await withClient(async (a) =>
    withClient(async (b) => {
      const t = tag("rtt-race");
      await b.query("BEGIN");
      try {
        const school = await place(b, t);
        const bPid = (await b.query(`SELECT pg_backend_pid() AS p`)).rows[0].p as number;
        await a.query("BEGIN");
        await a.query(`SELECT * FROM public.rtt_enrolment_backfill()`);
        const insert = b.query(`INSERT INTO teachers (school_id, full_name) VALUES ($1, $2) RETURNING id`, [school, `T ${t}`]);
        let waiting = false;
        for (let i = 0; i < 100 && !waiting; i++) {
          waiting = (await a.query(`SELECT count(*)::int AS n FROM pg_locks WHERE pid = $1 AND NOT granted`, [bPid])).rows[0].n > 0;
          if (!waiting) await new Promise((r) => setTimeout(r, 50));
        }
        assert.ok(waiting, "the insert waits for the backfill's lock");
        await a.query("ROLLBACK");
        const id = (await insert).rows[0].id as string;
        assert.deepEqual((await enrolmentsOf(b, [id])).map((e) => [e.status, e.source]), [["active", "auto"]]);
      } finally {
        await a.query("ROLLBACK").catch(() => undefined);
        await b.query("ROLLBACK").catch(() => undefined);
      }
    }),
  );
});
