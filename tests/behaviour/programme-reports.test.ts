// Programme reports (spec 172, R7: AR-02): /admin/programmes/reports and its CSV.
//
// A world built by hand: two tracking programmes with their phases and a third
// with none, cohorts in each, ASCEND participants in two districts (one with a
// school, one with only a district, one with no place) and an RTT teacher whose
// current school is in the first district; a withdrawn participant (whose marks,
// tasks and phase must reach no total), a cancelled session (marked before it
// was cancelled), a session still to come and a dateless one.
//
// Every figure of every row is compared with raw SQL counts run in one
// REPEATABLE READ transaction, written without lib/programmes (they read a
// session's date, not the library's held rule; they find a participant's place
// with a UNION of the two ways to have one). Then each filter, alone and
// together, must narrow the rows to exactly what the same SQL finds.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import "./_ui.js";
import { render, withAppRouter, decodeEntities, request } from "./_ui.js";
import { signIn, outcome, closeAppDb } from "./_server-actions.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { phoneLayoutIssues } from "./_phone-layout.js";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";
import { shown as shownFigures } from "../../apps/web/src/lib/programmes/reports.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const DOC = readFileSync(new URL("../../docs/audit-actions.md", import.meta.url), "utf8");
const PAGE = "../../apps/web/src/app/(authenticated)/admin/programmes/reports/page.tsx";

const lib = () => import("../../apps/web/src/lib/programmes/reports.ts");
const route = () => import("../../apps/web/src/app/api/admin/programmes/reports/route.ts");
const appDb = async () => (await import("@gml/db")).db;

type Report = Awaited<ReturnType<Awaited<ReturnType<typeof lib>>["programmeReport"]>>;
type Scope = { programme?: string; cohort?: string; district?: string; zone?: string };

async function world(f: Fixture, t: string) {
  const state = await f.row("states", { name: `State ${t}`, code: t.slice(-8) });
  const district = (n: string) => f.row("districts", { name: `${n} ${t}`, code: `${n}${t.slice(-10)}`, state_id: state });
  const d1 = await district("D1");
  const d2 = await district("D2");
  const zone = (n: string, d: string) => f.row("zones", { district_id: d, name: `${n} ${t}` });
  const z1a = await zone("Z1a", d1);
  const z1b = await zone("Z1b", d1);
  const z2 = await zone("Z2", d2);
  const school = (n: string, z: string) => f.row("schools", { zone_id: z, name: `${n} ${t}`, code: `${n}${t.slice(-10)}` });
  const s1a = await school("S1a", z1a);
  const s1b = await school("S1b", z1b);
  const s2 = await school("S2", z2);

  const leader = (n: string, place: Record<string, unknown>) => f.row("ascend_participants", { full_name: `${n} ${t}`, state_id: state, ...place });
  const atSchool = (s: string, z: string, d: string) => ({ institution_kind: "school", school_id: s, zone_id: z, district_id: d });
  const p = {
    a1: await leader("A1", atSchool(s1a, z1a, d1)),
    a2: await leader("A2", atSchool(s1b, z1b, d1)),
    a3: await leader("A3", atSchool(s2, z2, d2)),
    // A district office: a district and no zone, so a zone filter cannot find her.
    a4: await leader("A4", { institution_kind: "institution", institution_name: "DIET", district_id: d2 }),
    a5: await leader("A5", atSchool(s2, z2, d2)),
    a6: await f.row("ascend_participants", { full_name: `A6 ${t}`, institution_kind: "na" }),
  };

  const programme = (n: string) => f.row("programmes", { code: `${n}${t.slice(-22)}`.slice(0, 24), name: `Prog ${n} ${t}`, workflow: "tracking" });
  const pA = await programme("A");
  const pB = await programme("B");
  const pC = await programme("C"); // no phases
  const phase = (programmeId: string, label: string, sequence: number) => f.row("phases", { programme_id: programmeId, label: `${label} ${t}`, sequence });
  const phA1 = await phase(pA, "A1", 1);
  const phA2 = await phase(pA, "A2", 2);
  const phB1 = await phase(pB, "B1", 1);
  const cohort = (programmeId: string, n: string) => f.row("cohorts", { programme_id: programmeId, code: n, label: `${n} ${t}` });
  const cA1 = await cohort(pA, "CA1");
  const cA2 = await cohort(pA, "CA2");
  const cB1 = await cohort(pB, "CB1");
  const cC1 = await cohort(pC, "CC1");

  const enrol = (programmeId: string, cohortId: string, who: Record<string, string>, status = "active") =>
    f.row("programme_enrolments", {
      programme_id: programmeId,
      cohort_id: cohortId,
      ...who,
      status,
      ...(status === "active" || status === "paused" ? {} : { ended_on: "2026-01-01" }),
    });
  const e = {
    e1: await enrol(pA, cA1, { ascend_participant_id: p.a1 }),
    e2: await enrol(pA, cA1, { ascend_participant_id: p.a2 }, "paused"),
    e3: await enrol(pA, cA1, { ascend_participant_id: p.a3 }, "completed"),
    e4: await enrol(pA, cA1, { ascend_participant_id: p.a4 }), // withdrawn below, once her marks and task are in
    e5: await enrol(pA, cA2, { ascend_participant_id: p.a5 }),
    e6: await enrol(pB, cB1, { ascend_participant_id: p.a6 }),
  };
  // An RTT teacher: her place is her current school's.
  const teacher = await f.row("teachers", { school_id: s1b, full_name: `Teacher ${t}` });
  // Her automatic RTT-ALL enrolment (_post/024).
  const et = (await f.c.query(`SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND cohort_id = $2`, [teacher, RTT_ALL])).rows[0].id as string;

  const session = (programmeId: string, cohortId: string, sequence: number, values: Record<string, unknown>) =>
    f.row("rtt_sessions", { programme_id: programmeId, cohort_id: cohortId, sequence, title: `S${sequence} ${t}`, ...values });
  const s = {
    held: await session(pA, cA1, 1, { status: "held", scheduled_at: at(-10) }),
    past: await session(pA, cA1, 2, { status: "scheduled", scheduled_at: at(-5) }), // never flipped: it happened
    cancelled: await session(pA, cA1, 3, { status: "scheduled", scheduled_at: at(-3) }), // cancelled below, after it was marked
    future: await session(pA, cA1, 4, { status: "scheduled", scheduled_at: at(3) }),
    a2held: await session(pA, cA2, 1, { status: "held", scheduled_at: at(-4) }),
    a2dateless: await session(pA, cA2, 2, { status: "scheduled", scheduled_at: null }),
    b1held: await session(pB, cB1, 1, { status: "held", scheduled_at: at(-2) }),
  };
  const mark = (enrolment: string, sessionId: string, status: string, minutes: number | null = null) =>
    f.row("rtt_attendance", { rtt_session_id: sessionId, enrolment_id: enrolment, status, minutes_attended: minutes });
  await mark(e.e1, s.held, "present", 60);
  await mark(e.e1, s.past, "late", 45);
  await mark(e.e1, s.cancelled, "present", 30);
  await mark(e.e1, s.future, "present", 99);
  await mark(e.e2, s.held, "absent");
  await mark(e.e2, s.past, "excused");
  await mark(e.e3, s.held, "present", 60);
  await mark(e.e4, s.held, "present", 60);
  await mark(e.e4, s.past, "present", 60);
  await mark(e.e5, s.a2held, "present", 60);
  await mark(e.e6, s.b1held, "present", 60);
  await f.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [s.cancelled]);

  const done = (enrolment: string, phaseId: string, programmeId: string, status: string) =>
    f.row("enrolment_phases", { enrolment_id: enrolment, programme_id: programmeId, phase_id: phaseId, status, ...(status === "completed" ? { completed_on: "2026-02-01" } : {}) });
  await done(e.e1, phA1, pA, "completed");
  await done(e.e1, phA2, pA, "in_progress");
  await done(e.e2, phA1, pA, "incomplete");
  await done(e.e3, phA1, pA, "exempt");
  await done(e.e4, phA1, pA, "completed");
  await done(e.e5, phA1, pA, "in_progress");
  await done(e.e6, phB1, pB, "completed");

  const task = (values: Record<string, unknown>) => f.row("assignments", { programme_id: pA, title: `Task ${t}`, required_for_completion: true, ...values });
  const t1 = await task({ requires_review: true }); // every cohort of A
  const t2 = await task({ cohort_id: cA2, kind: "reflection", requires_review: false });
  await task({ required_for_completion: false }); // not required
  await task({ active: false }); // not active
  const submit = async (assignment: string, enrolment: string, approve: boolean) => {
    const id = await f.row("assignment_submissions", { assignment_id: assignment, programme_id: pA, enrolment_id: enrolment, status: "submitted", submitted_at: new Date() });
    if (approve) await f.c.query(`UPDATE assignment_submissions SET status = 'approved', decided_at = now() WHERE id = $1`, [id]);
  };
  await submit(t1, e.e1, true); // done
  await submit(t1, e.e2, false); // submitted, but the task needs review: not done
  await submit(t1, e.e4, true); // done, but she is withdrawn below
  await submit(t2, e.e5, false); // a reflection needs no review: done
  await f.c.query(`UPDATE programme_enrolments SET status = 'withdrawn', ended_on = '2026-01-01' WHERE id = $1`, [e.e4]);

  const users = {
    admin: await f.user("programme_admin", "padmin"),
    sadmin: await f.user("super_admin", "sadmin"),
    member: await f.user("member", "member"),
    teacher: await f.user("teacher", "teacher"),
    observer: await f.user("observer", "observer"),
    mentor: await f.user("mentor", "mentor"),
  };
  return { state, d1, d2, z1a, z1b, z2, pA, pB, pC, cA1, cA2, cB1, cC1, phA1, phA2, phB1, e, et, users, t };
}
type World = Awaited<ReturnType<typeof world>>;

/** The fixture's cleanup deletes submitted attempts, which the rules keep; the triggers are bypassed for it. */
async function withWorld(body: (w: World, c: Client) => Promise<void>) {
  await withClient(async (c) => {
    const t = tag("prep");
    const f = fixture(c, t);
    try {
      await body(await world(f, t), c);
    } finally {
      signIn(null);
      await c.query(`SET session_replication_role = replica`);
      try {
        await f.cleanup();
      } finally {
        await c.query(`SET session_replication_role = origin`);
      }
    }
  });
}

type Figures = {
  enrolments: Record<string, number>;
  held: number;
  attended: number;
  possible: number;
  tasks: [number, number];
  phase: Record<string, number>;
};

/** What the report must show for `scope`, from raw SQL in one REPEATABLE READ snapshot, keyed `cohort:phase`. */
async function expected(c: Client, scope: Scope): Promise<Map<string, Figures>> {
  const out = new Map<string, Figures>();
  const q = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows;
  await c.query(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`);
  try {
    const args = [scope.programme ?? null, scope.cohort ?? null, scope.district ?? null, scope.zone ?? null];
    const ids = (
      await q(
        `SELECT e.id FROM programme_enrolments e JOIN ascend_participants ap ON ap.id = e.ascend_participant_id
          WHERE ($1::uuid IS NULL OR e.programme_id = $1) AND ($2::uuid IS NULL OR e.cohort_id = $2)
            AND ($3::uuid IS NULL OR ap.district_id = $3) AND ($4::uuid IS NULL OR ap.zone_id = $4)
         UNION
         SELECT e.id FROM programme_enrolments e JOIN teachers t ON t.id = e.teacher_id
           JOIN schools s ON s.id = t.school_id JOIN zones z ON z.id = s.zone_id
          WHERE ($1::uuid IS NULL OR e.programme_id = $1) AND ($2::uuid IS NULL OR e.cohort_id = $2)
            AND ($3::uuid IS NULL OR z.district_id = $3) AND ($4::uuid IS NULL OR s.zone_id = $4)`,
        args,
      )
    ).map((r) => r.id as string);
    const placed = !!(scope.district || scope.zone);
    const combos = await q(
      `SELECT c.id AS cohort, p.id AS phase FROM cohorts c LEFT JOIN phases p ON p.programme_id = c.programme_id
        WHERE ($1::uuid IS NULL OR c.programme_id = $1) AND ($2::uuid IS NULL OR c.id = $2)`,
      args.slice(0, 2),
    );
    for (const { cohort, phase } of combos as Array<{ cohort: string; phase: string | null }>) {
      const [{ n: inScope }] = await q(`SELECT count(*)::int AS n FROM programme_enrolments WHERE id = ANY($1) AND cohort_id = $2`, [ids, cohort]);
      if (placed && !inScope) continue;
      const enrolments: Record<string, number> = { active: 0, paused: 0, withdrawn: 0, completed: 0, not_completed: 0 };
      for (const r of await q(`SELECT status, count(*)::int AS n FROM programme_enrolments WHERE id = ANY($1) AND cohort_id = $2 GROUP BY status`, [ids, cohort])) enrolments[r.status] = r.n;
      const [{ n: held }] = await q(`SELECT count(*)::int AS n FROM rtt_sessions WHERE cohort_id = $1 AND status <> 'cancelled' AND scheduled_at < now()`, [cohort]);
      const [{ n: counted }] = await q(`SELECT count(*)::int AS n FROM programme_enrolments WHERE id = ANY($1) AND cohort_id = $2 AND status <> 'withdrawn'`, [ids, cohort]);
      const [{ n: attended }] = await q(
        `SELECT count(*)::int AS n FROM rtt_attendance a
           JOIN rtt_sessions s ON s.id = a.rtt_session_id
           JOIN programme_enrolments e ON e.id = a.enrolment_id
          WHERE e.id = ANY($1) AND e.cohort_id = $2 AND e.status <> 'withdrawn'
            AND s.cohort_id = $2 AND s.status <> 'cancelled' AND s.scheduled_at < now() AND a.status IN ('present', 'late')`,
        [ids, cohort],
      );
      const [tasks] = await q(
        `SELECT count(*)::int AS required,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM assignment_submissions u WHERE u.assignment_id = a.id AND u.enrolment_id = e.id
                  AND (u.status = 'approved' OR (u.status = 'submitted' AND NOT a.requires_review))))::int AS done
           FROM programme_enrolments e
           JOIN assignments a ON a.programme_id = e.programme_id AND a.required_for_completion AND a.active AND (a.cohort_id IS NULL OR a.cohort_id = e.cohort_id)
          WHERE e.id = ANY($1) AND e.cohort_id = $2 AND e.status <> 'withdrawn'`,
        [ids, cohort],
      );
      const status: Record<string, number> = { not_started: 0, in_progress: 0, completed: 0, incomplete: 0, exempt: 0 };
      if (phase) {
        let rows = 0;
        for (const r of await q(
          `SELECT ep.status, count(*)::int AS n FROM enrolment_phases ep JOIN programme_enrolments e ON e.id = ep.enrolment_id
            WHERE e.id = ANY($1) AND e.cohort_id = $2 AND ep.phase_id = $3 AND e.status <> 'withdrawn' GROUP BY ep.status`,
          [ids, cohort, phase],
        )) {
          status[r.status] = r.n;
          rows += r.n;
        }
        status.not_started = counted - rows;
      }
      out.set(`${cohort}:${phase ?? ""}`, { enrolments, held, attended, possible: held * counted, tasks: [tasks.done, tasks.required], phase: status });
    }
  } finally {
    await c.query(`COMMIT`);
  }
  return out;
}

const actual = (rows: Report): Map<string, Figures> =>
  new Map(
    rows.map((r) => [
      `${r.cohortId}:${r.phaseId ?? ""}`,
      { enrolments: r.enrolments, held: r.sessionsHeld, attended: r.attended, possible: r.possible, tasks: [r.tasksDone, r.tasksRequired], phase: r.phaseStatus },
    ]),
  );
const asObject = (m: Map<string, Figures>) => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)));

async function report(scope: Scope): Promise<Report> {
  const { programmeReport, reportFilter } = await lib();
  return programmeReport(await appDb(), reportFilter(scope));
}
/** Only the rows of this world's programmes, in the report's order. */
const mine = (w: World, rows: Report) => rows.filter((r) => [w.pA, w.pB, w.pC].includes(r.programmeId));
const exact = (r: Report[number]) => ({
  cohort: r.cohortId,
  phase: r.phaseId,
  enrolments: [r.enrolments.active, r.enrolments.paused, r.enrolments.withdrawn, r.enrolments.completed, r.enrolments.not_completed],
  held: r.sessionsHeld,
  attended: [r.attended, r.possible],
  tasks: [r.tasksDone, r.tasksRequired],
  phase_status: [r.phaseStatus.not_started, r.phaseStatus.in_progress, r.phaseStatus.completed, r.phaseStatus.incomplete, r.phaseStatus.exempt],
});

test("every figure of every row equals raw SQL counts in a REPEATABLE READ snapshot, and the rows are exactly as built", { skip }, async () => {
  await withWorld(async (w, c) => {
    // Programme by programme: other test files add programmes, cohorts and phases (RTT's too) while this runs.
    for (const programme of [w.pA, w.pB, w.pC]) {
      assert.deepEqual(asObject(actual(await report({ programme }))), asObject(await expected(c, { programme })), "every cohort and phase of the programme");
    }
    const rows = await report({});

    // Exact, so the SQL above is not the only thing the library has to agree with. Order: programme, cohort, phase.
    //                                                    active paused withdrawn completed not_completed | held | attended of possible | tasks done, required | phase: not started, in progress, completed, incomplete, exempt
    assert.deepEqual(mine(w, rows).map(exact), [
      { cohort: w.cA1, phase: w.phA1, enrolments: [1, 1, 1, 1, 0], held: 2, attended: [3, 6], tasks: [1, 3], phase_status: [0, 0, 1, 1, 1] },
      { cohort: w.cA1, phase: w.phA2, enrolments: [1, 1, 1, 1, 0], held: 2, attended: [3, 6], tasks: [1, 3], phase_status: [2, 1, 0, 0, 0] },
      { cohort: w.cA2, phase: w.phA1, enrolments: [1, 0, 0, 0, 0], held: 1, attended: [1, 1], tasks: [1, 2], phase_status: [0, 1, 0, 0, 0] },
      { cohort: w.cA2, phase: w.phA2, enrolments: [1, 0, 0, 0, 0], held: 1, attended: [1, 1], tasks: [1, 2], phase_status: [1, 0, 0, 0, 0] },
      { cohort: w.cB1, phase: w.phB1, enrolments: [1, 0, 0, 0, 0], held: 1, attended: [1, 1], tasks: [0, 0], phase_status: [0, 0, 1, 0, 0] },
      { cohort: w.cC1, phase: null, enrolments: [0, 0, 0, 0, 0], held: 0, attended: [0, 0], tasks: [0, 0], phase_status: [0, 0, 0, 0, 0] },
    ]);
    // A1's withdrawn A4 (two marks, a completed phase, an approved task) is in the Withdrawn count and nowhere else;
    // the cancelled session's mark and the future session's mark never count, and the dateless session is not held.
    // The RTT teacher is counted in RTT's cohort.
    const rtt = rows.filter((r) => r.cohortId === RTT_ALL);
    assert.ok(rtt.length >= 1 && rtt.every((r) => r.enrolments.active >= 1), "RTT-ALL has her enrolment");
  });
});

test("each filter narrows the rows to what the same SQL finds: programme, cohort, district, zone, and together", { skip }, async () => {
  await withWorld(async (w, c) => {
    const cases: Array<[string, Scope]> = [
      ["programme A", { programme: w.pA }],
      ["programme B", { programme: w.pB }],
      ["programme C, which has no phases", { programme: w.pC }],
      ["cohort A2", { cohort: w.cA2 }],
      ["district 1", { district: w.d1 }],
      ["district 2", { district: w.d2 }],
      ["zone 1a", { zone: w.z1a }],
      ["zone 1b", { zone: w.z1b }],
      ["zone 2", { zone: w.z2 }],
      ["programme A in district 2", { programme: w.pA, district: w.d2 }],
      ["cohort A1 in zone 2", { cohort: w.cA1, zone: w.z2 }],
      ["district 1 and a zone of district 2: nobody", { district: w.d1, zone: w.z2 }],
      ["programme B and cohort A1: nothing", { programme: w.pB, cohort: w.cA1 }],
    ];
    // RTT-ALL's rows are left out here: other test files add RTT phases while this runs, so its row
    // set can change between the two reads. The RTT teacher's place is checked on its own below.
    const notRtt = (m: Map<string, Figures>) => new Map([...m].filter(([key]) => !key.startsWith(`${RTT_ALL}:`)));
    for (const [name, scope] of cases) {
      assert.deepEqual(asObject(notRtt(actual(await report(scope)))), asObject(notRtt(await expected(c, scope))), name);
    }

    // And the narrowing itself, spelled out: who is in which place.
    const cohorts = async (scope: Scope) => [...new Set(mine(w, await report(scope)).map((r) => r.cohortId))];
    assert.deepEqual(await cohorts({ programme: w.pB }), [w.cB1]);
    assert.deepEqual(await cohorts({ cohort: w.cA2 }), [w.cA2]);
    assert.deepEqual(await cohorts({ district: w.d1 }), [w.cA1], "A1 (school in zone 1a) and A2 (zone 1b) are in district 1; nobody else is");
    assert.deepEqual(await cohorts({ district: w.d2 }), [w.cA1, w.cA2], "A3, A4 and A5 are in district 2");
    assert.deepEqual(await cohorts({}), [w.cA1, w.cA2, w.cB1, w.cC1], "no place: the empty cohort and A6 (no place) are in");

    const d1 = mine(w, await report({ district: w.d1 })).map(exact);
    assert.deepEqual(d1.map((r) => [r.enrolments, r.held, r.attended, r.tasks]), [
      [[1, 1, 0, 0, 0], 2, [2, 4], [1, 2]],
      [[1, 1, 0, 0, 0], 2, [2, 4], [1, 2]],
    ], "district 1: A1 active and A2 paused; A3's and A5's marks, and the withdrawn A4's, are not here");
    const z1b = (await report({ zone: w.z1b })).filter((r) => r.cohortId === w.cA1).map(exact)[0]!;
    assert.deepEqual([z1b.enrolments, z1b.attended], [[0, 1, 0, 0, 0], [0, 2]], "zone 1b: only A2, paused, with no attendance");
    const rttD1 = (await report({ district: w.d1 })).filter((r) => r.cohortId === RTT_ALL);
    assert.ok(rttD1.length >= 1 && rttD1.every((r) => r.enrolments.active === 1), "the teacher's school is in district 1");
    assert.equal((await report({ district: w.d2 })).filter((r) => r.cohortId === RTT_ALL).length, 0, "and not in district 2");
    const z2 = (await report({ zone: w.z2 })).filter((r) => r.cohortId === w.cA1).map(exact)[0]!;
    assert.deepEqual(z2.enrolments, [0, 0, 0, 1, 0], "zone 2 has A3 only: A4 has a district and no zone");

    // Not a uuid: no filter; a uuid nothing has: no rows.
    const { reportFilter } = await lib();
    assert.deepEqual(reportFilter({ programme: "nope", district: "x" }), { programmeId: null, cohortId: null, districtId: null, zoneId: null });
    assert.deepEqual(await report({ cohort: "00000000-0000-0000-0000-00000000dead" }), []);
  });
});

const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};

type Who = { id: string; role: string } | null;
async function open(who: Who, searchParams: Record<string, string> = {}) {
  const { default: Page } = await import(PAGE);
  signIn(who);
  return outcome(async () => String(await render(withAppRouter(await Page({ searchParams: Promise.resolve(searchParams) })))));
}
const shown = (o: Awaited<ReturnType<typeof open>>): string => {
  assert.equal(o.kind, "returned", JSON.stringify(o));
  return (o as { value: string }).value;
};
/** The report table's rows as the cells a reader sees, keyed `cohort:phase`. */
function tableRows(html: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const cohort = /data-cohort-id="([^"]+)"/.exec(m[1]!)?.[1];
    if (!cohort) continue;
    const phase = /data-phase-id="([^"]*)"/.exec(m[1]!)?.[1] ?? "";
    out.set(`${cohort}:${phase}`, [...m[2]!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1]!).trim()));
  }
  return out;
}

test("the page shows the report's rows and filters, and only admins open it", { skip }, async () => {
  await withWorld(async (w) => {
    const admin = { id: w.users.admin, role: "programme_admin" };
    // This world's rows only: other test files add programmes, cohorts and phases while this runs.
    const rows = mine(w, await report({}));
    const html = shown(await open(admin));
    const cells = tableRows(html);
    // A cohort's own figures on its first row only, so columns add up; RTT shows no sessions, attendance or phases.
    for (const { row: r, cohort, sessions, phase: phased } of shownFigures(rows)) {
      const got = cells.get(`${r.cohortId}:${r.phaseId ?? ""}`);
      assert.ok(got, `a row for ${r.cohort} / ${r.phase}`);
      const dash = (on: boolean, v: string[]) => (on ? v : v.map(() => "—"));
      assert.deepEqual(got, [
        r.programme,
        r.cohort,
        r.phase ?? "No phases",
        ...dash(cohort, [r.enrolments.active, r.enrolments.paused, r.enrolments.withdrawn, r.enrolments.completed, r.enrolments.not_completed].map(String)),
        ...dash(sessions, [String(r.sessionsHeld), `${r.attended} of ${r.possible}`]),
        ...dash(cohort, [r.tasksRequired ? `${r.tasksDone} of ${r.tasksRequired}` : "None set"]),
        ...dash(phased, [r.phaseStatus.not_started, r.phaseStatus.in_progress, r.phaseStatus.completed, r.phaseStatus.incomplete, r.phaseStatus.exempt].map(String)),
      ]);
      if (r.workflow === "rtt") assert.ok(!sessions && !phased, "RTT rows never show session or phase figures");
    }
    assert.ok(shownFigures(rows).some((s) => !s.cohort), "a cohort with two phases shows its figures once");
    const ours = new Set(rows.map((r) => r.cohortId));
    assert.equal([...cells.keys()].filter((k) => ours.has(k.split(":")[0]!)).length, rows.length, "one table row for each of the world's report rows");
    assert.match(html, new RegExp(`href="/admin/programmes/cohorts/${w.cA1}"`), "a cohort opens its page");
    assert.match(html, /href="\/admin\/programmes\/workbook\/progress"/, "the workbook's tasks are not counted here: the way to them");
    // UAT I-10: programme, cohort and phase stay in view, and on a phone every figure carries its heading.
    const line = new RegExp(`<tr data-cohort-id="${w.cA1}"[\\s\\S]*?</tr>`).exec(html)![0];
    const tds = line.match(/<td\b[^>]*>/g)!;
    assert.equal(tds.length, 16);
    assert.ok(tds.every((d) => /data-label="[^"]+"/.test(d)), line);
    assert.deepEqual(tds.map((d) => /data-stick="(\d)"/.exec(d)?.[1]).filter(Boolean), ["1", "2", "3"]);

    // A filtered view: the same rows as the library gives, the form keeps the choice, the CSV link carries it.
    const filtered = shown(await open(admin, { district: w.d2, programme: w.pA }));
    assert.deepEqual([...tableRows(filtered).keys()].sort(), (await report({ district: w.d2, programme: w.pA })).map((r) => `${r.cohortId}:${r.phaseId ?? ""}`).sort());
    assert.match(filtered, new RegExp(`<option value="${w.d2}" selected`), "the district stays chosen");
    assert.match(filtered, new RegExp(`href="/api/admin/programmes/reports\\?programme=${w.pA}&amp;district=${w.d2}"`));
    assert.match(shown(await open(admin, { zone: w.z1a, district: w.d2 })), new RegExp(msg("en", "admin.report.empty")), "district 2 and a zone of district 1: nobody");
    // The overview links to it.
    const { default: Overview } = await import("../../apps/web/src/app/(authenticated)/admin/programmes/page.tsx");
    signIn(admin);
    assert.match(String(await render(withAppRouter(await Overview()))), /href="\/admin\/programmes\/reports"/);

    // At 360px: the table scrolls inside its box, the filters wrap.
    assert.deepEqual(await phoneLayoutIssues(html), []);

    for (const [role, id] of [["member", w.users.member], ["teacher", w.users.teacher], ["observer", w.users.observer], ["mentor", w.users.mentor]] as const) {
      assert.deepEqual(await open({ id, role }), { kind: "redirect", location: "/forbidden" }, role);
    }
    assert.deepEqual(await open(null), { kind: "redirect", location: "/login" });
    assert.ok(shown(await open({ id: w.users.sadmin, role: "super_admin" })).includes(`Prog A ${w.t}`));
  });
});

test("the page renders in English, Hindi and Bhoti", { skip }, async () => {
  await withWorld(async (w) => {
    const admin = { id: w.users.admin, role: "programme_admin" };
    for (const locale of ["en", "hi", "bo"] as const) {
      request.locale = locale;
      const plain = text(shown(await open(admin)));
      for (const key of ["title", "note", "filters.programme", "filters.cohort", "filters.district", "filters.zone", "filters.all", "filters.show", "col.programme", "col.cohort", "col.phase", "col.enrolments", "col.sessions", "col.attendance", "col.tasks", "col.phaseStatus", "noPhase"]) {
        assert.ok(plain.includes(msg(locale, `admin.report.${key}`)), `${locale}: ${key}`);
      }
      for (const key of ["active", "paused", "withdrawn", "completed", "not_completed"]) assert.ok(plain.includes(msg(locale, `admin.cohort.status.${key}`)), `${locale}: ${key}`);
      assert.ok(plain.includes(msg(locale, "admin.cohort.download")));
      const none = text(shown(await open(admin, { cohort: "00000000-0000-0000-0000-00000000dead" })));
      assert.ok(none.includes(msg(locale, "admin.report.empty")), `${locale}: empty`);
      if (locale !== "en") {
        for (const key of ["title", "note", "filters.show", "col.phaseStatus", "empty"]) {
          assert.notEqual(msg(locale, `admin.report.${key}`), msg("en", `admin.report.${key}`), `${locale}: ${key} is translated`);
        }
        // Not the fallback: the locale's own file has the keys.
        assert.deepEqual(Object.keys(loadMessages(locale).admin!.report as object).sort(), Object.keys(loadMessages("en").admin!.report as object).sort());
      }
      assert.deepEqual(await phoneLayoutIssues(shown(await open(admin))), [], `${locale} at phone width`);
    }
  });
});

const documented = (action: string): { keys: Set<string>; line: string } => {
  const line = DOC.split("\n").find((l) => l.startsWith(`| \`${action}\` |`));
  assert.ok(line, `${action} is not in docs/audit-actions.md`);
  const cell = line.split("|").slice(1, -1)[2]!;
  return { keys: new Set([...cell.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)`/g)].map((m) => m[1]!)), line };
};

test("the CSV: the page's rows, admins only, byte order mark, audited with its filters", { skip }, async () => {
  await withWorld(async (w, c) => {
    const { GET } = await route();
    const get = (who: Who, query = "") => {
      signIn(who);
      return GET(new Request(`http://app.test/api/admin/programmes/reports${query}`));
    };
    const audits = async (userId: string) =>
      (await c.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'programme_report.exported' AND user_id = $1 ORDER BY created_at`, [userId])).rows;

    assert.equal((await get(null)).status, 401);
    for (const [role, id] of [["member", w.users.member], ["teacher", w.users.teacher], ["observer", w.users.observer], ["mentor", w.users.mentor]] as const) {
      assert.equal((await get({ id, role })).status, 403, role);
      assert.deepEqual(await audits(id), [], `${role}: a refused export writes nothing`);
    }

    const admin = { id: w.users.admin, role: "programme_admin" };
    const res = await get(admin, `?programme=${w.pA}&district=${w.d2}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(res.headers.get("content-disposition") ?? "", /programme-report\.csv/);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], "a byte order mark (text() would strip it)");
    const lines = bytes.subarray(3).toString("utf8").trim().split(/\r?\n/);
    assert.equal(
      lines[0],
      "programme,cohort,phase,enrolments_active,enrolments_paused,enrolments_withdrawn,enrolments_completed,enrolments_not_completed,sessions_held,attended,possible,certificate_tasks_done,certificate_tasks,phase_not_started,phase_in_progress,phase_completed,phase_incomplete,phase_exempt",
    );
    // The same rows the page shows for that filter: A's two cohorts in district 2, each in both phases.
    const rows = await report({ programme: w.pA, district: w.d2 });
    assert.equal(lines.length - 1, rows.length);
    const blank = (on: boolean, v: unknown[]) => (on ? v : v.map(() => ""));
    assert.deepEqual(
      lines.slice(1),
      shownFigures(rows).map(({ row: r, cohort, sessions, phase }) =>
        [
          r.programme, r.cohort, r.phase,
          ...blank(cohort, [r.enrolments.active, r.enrolments.paused, r.enrolments.withdrawn, r.enrolments.completed, r.enrolments.not_completed]),
          ...blank(sessions, [r.sessionsHeld, r.attended, r.possible]),
          ...blank(cohort, [r.tasksDone, r.tasksRequired]),
          ...blank(phase, [r.phaseStatus.not_started, r.phaseStatus.in_progress, r.phaseStatus.completed, r.phaseStatus.incomplete, r.phaseStatus.exempt]),
        ].join(","),
      ),
    );
    // Each column adds up: the active enrolments in the file equal the raw count for that filter, once per enrolment.
    const activeCol = lines[0]!.split(",").indexOf("enrolments_active");
    const fileActive = lines.slice(1).reduce((n, l) => n + Number(l.split(",")[activeCol] || 0), 0);
    assert.equal(fileActive, rows.filter((r, i) => i === 0 || rows[i - 1]!.cohortId !== r.cohortId).reduce((n, r) => n + r.enrolments.active, 0));
    assert.deepEqual(lines[1]!.split(",").slice(0, 3), [`Prog A ${w.t}`, `CA1 ${w.t}`, `A1 ${w.t}`]);

    // Audited, with the filter it was cut by, and as documented.
    const [row, ...rest] = await audits(w.users.admin);
    assert.equal(rest.length, 0, "one export, one row");
    assert.equal(row.entity_type, "programme_report");
    assert.equal(row.entity_id, null);
    assert.deepEqual(row.metadata, { rowCount: rows.length, programmeId: w.pA, cohortId: null, districtId: w.d2, zoneId: null });
    const { keys, line } = documented("programme_report.exported");
    assert.deepEqual([...keys].sort(), Object.keys(row.metadata).sort(), `docs/audit-actions.md names exactly the keys written: ${line}`);

    // A super admin may too; the unfiltered file has every row, and a filter that is not a uuid is no filter.
    const all = await get({ id: w.users.sadmin, role: "super_admin" }, "?programme=not-a-uuid");
    assert.equal(all.status, 200);
    const allLines = (await all.text()).trim().split(/\r?\n/);
    // Counted against the export's own audit row: files running beside this one add and remove
    // cohorts and phases, so a second report({}) can see a different structure.
    const [sadminRow] = await audits(w.users.sadmin);
    assert.equal(allLines.length - 1, sadminRow.metadata.rowCount);
    assert.ok(sadminRow.metadata.rowCount >= rows.length);
    assert.deepEqual(sadminRow.metadata.programmeId, null);
  });
});
