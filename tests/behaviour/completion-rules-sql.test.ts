// Programme completion in SQL (spec 172, AP-J; _post/025), on real Postgres.
//
// completion_rule_status is the one definition of "met". The deferred triggers
// apply it at the commit of every write to the evidence -- marks (taken by an
// administrator, AP-D), attempts and phases -- and of an enrolment's status;
// turning a rule on and the sweep apply it to everyone in scope.
//
// The definition and the RTT trigger path run in a transaction that is rolled
// back (SET CONSTRAINTS ALL IMMEDIATE fires the deferred triggers inside it),
// so no other file ever sees their rows or their active rule. What happens AT
// COMMIT -- completion, lapses, reopening, activation, two writers, failures --
// needs real commits: each such test builds a tracking programme of its own,
// which no other file's enrolment belongs to, and removes it again. Other
// files' workers may run the nightly sweep meanwhile, so an assertion depends
// on what is recorded, never on which evaluation recorded it.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import type { Client } from "pg";
import { needsDatabase, withClient, connect, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { signIn, outcome, form, closeAppDb } from "./_server-actions.js";
import { assertDocumented } from "./_teaching-world.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const RTT = "00000000-0000-0000-0000-000000000101";
const DAY = 86_400_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** `p`, or a failure once it has waited 5 s (a commit queued behind another's lock). */
const within = <T>(p: Promise<T>, what: string): Promise<T> =>
  Promise.race([p, sleep(5000).then(() => Promise.reject(new Error(`${what} waited for a lock`)))]);
/** Today in Asia/Kolkata, the day the database records a completion on. */
const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
type PgError = { constraint?: string };
type Item = { phase: string } | { task: string } | { session: string };
type StatusRow = {
  enrolment_id: string;
  rule_id: string;
  sessions_required: number;
  sessions_held: number;
  sessions_attended: number;
  phases_required: number;
  phases_done: number;
  tasks_required: number;
  tasks_done: number;
  missing_phase_ids: string[];
  missing_assignment_ids: string[];
  met: boolean;
};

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

/** The WARNINGs `c` receives while `body` runs. */
async function warningsDuring(c: Client, body: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const listen = (n: { severity?: string; message?: string }) => void (n.severity === "WARNING" && seen.push(n.message ?? ""));
  c.on("notice", listen);
  try {
    await body();
  } finally {
    c.off("notice", listen);
  }
  return seen;
}

/**
 * A tracking programme with cohorts C1 and C2 and an administrator, on `c`.
 * Committed unless the caller holds a transaction open; `cleanup` removes it.
 */
async function world(c: Client, t: string) {
  const f = fixture(c, t);
  const short = t.slice(-8);
  const programme = await f.row("programmes", { code: `C${t.slice(-22)}`, name: `Completion ${t}`, workflow: "tracking" });
  const c1 = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const c2 = await f.row("cohorts", { programme_id: programme, code: "C2", label: `C2 ${t}` });
  const admin = await f.user("programme_admin", "pa");
  let n = 0;

  const markSql = `INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status, marked_by_user_id) VALUES ($1, $2, $3, $4)
                   ON CONFLICT (rtt_session_id, enrolment_id) WHERE enrolment_id IS NOT NULL
                   DO UPDATE SET status = excluded.status, marked_by_user_id = excluded.marked_by_user_id, marked_at = now()`;
  const w = {
    f,
    t,
    programme,
    c1,
    c2,
    admin,
    phase: () => f.row("phases", { programme_id: programme, label: `P${++n} ${short}`, sequence: n }),
    session: (o: { cohort?: string; status?: "held" | "scheduled" | "cancelled"; at?: Date } = {}) =>
      f.row("rtt_sessions", {
        programme_id: programme,
        cohort_id: o.cohort ?? c1,
        sequence: ++n,
        title: `Session ${n} ${t}`,
        status: o.status ?? "held",
        scheduled_at: o.at ?? new Date(Date.now() - DAY),
        cancelled_at: o.status === "cancelled" ? new Date() : null,
      }),
    task: (o: { cohort?: string; review?: boolean } = {}) =>
      f.row("assignments", { programme_id: programme, cohort_id: o.cohort ?? null, title: `Task ${++n} ${t}`, requires_review: o.review ?? true }),
    enrol: async (o: { cohort?: string; user?: string; status?: string } = {}) => {
      const p = await f.row("ascend_participants", { full_name: `Learner ${++n} ${t}`, institution_kind: "na", user_id: o.user ?? null });
      return f.row("programme_enrolments", { programme_id: programme, cohort_id: o.cohort ?? c1, ascend_participant_id: p, status: o.status ?? "active" });
    },
    item: (rule: string, it: Item) =>
      c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, phase_id, assignment_id, rtt_session_id) VALUES ($1, $2, $3, $4, $5)`, [
        rule,
        programme,
        "phase" in it ? it.phase : null,
        "task" in it ? it.task : null,
        "session" in it ? it.session : null,
      ]),
    /** A rule (closing, 80%, every cohort, inactive by default) and its items. */
    rule: async (o: { closes?: boolean; pct?: number; cohort?: string; active?: boolean; items: Item[] }) => {
      const id = await f.row("completion_rules", {
        programme_id: programme,
        cohort_id: o.cohort ?? null,
        label: `Rule ${++n}`,
        closes_enrolment: o.closes ?? true,
        min_attendance_pct: o.pct ?? 80,
        active: o.active ?? false,
        created_by_user_id: admin,
      });
      for (const it of o.items) await w.item(id, it);
      return id;
    },
    activate: (rule: string, on = true) => c.query(`UPDATE completion_rules SET active = $2, updated_at = now() WHERE id = $1`, [rule, on]),
    /** A mark the administrator takes, on `db` (another connection, for the concurrency cases). */
    mark: (session: string, enrolment: string, status = "present", db: Client = c) => db.query(markSql, [session, enrolment, status, admin]),
    attempt: async (task: string, enrolment: string) =>
      (
        await c.query(
          `INSERT INTO assignment_submissions (assignment_id, programme_id, enrolment_id, status, body, submitted_at)
           VALUES ($1, $2, $3, 'submitted', 'My plan', now()) RETURNING id`,
          [task, programme, enrolment],
        )
      ).rows[0].id as string,
    approve: (submission: string, db: Client = c) =>
      db.query(`UPDATE assignment_submissions SET status = 'approved', decided_at = now(), decided_by_user_id = $2 WHERE id = $1`, [submission, admin]),
    phaseAs: (enrolment: string, phase: string, status: string, db: Client = c) =>
      db.query(
        `INSERT INTO enrolment_phases (enrolment_id, programme_id, phase_id, status, completed_on, recorded_by_user_id)
         VALUES ($1, $2, $3, $4::text, CASE WHEN $4::text = 'completed' THEN (now() AT TIME ZONE 'Asia/Kolkata')::date END, $5)
         ON CONFLICT (enrolment_id, phase_id) DO UPDATE
           SET status = excluded.status, completed_on = excluded.completed_on, recorded_by_user_id = excluded.recorded_by_user_id, updated_at = now()`,
        [enrolment, programme, phase, status, admin],
      ),
    status: async (enrolments: string[]) => {
      const { rows } = await c.query<StatusRow>(`SELECT * FROM public.completion_rule_status($1::uuid[], now())`, [enrolments]);
      return (enrolment: string, rule: string) => rows.find((r) => r.enrolment_id === enrolment && r.rule_id === rule);
    },
    completions: async (enrolment: string) =>
      (
        await c.query(
          `SELECT id, rule_id, method, closed_enrolment, recorded_by_user_id, evidence, completed_on::text, lapsed_at, revoked_at, revoked_by_user_id, revoke_reason
             FROM enrolment_completions WHERE enrolment_id = $1 ORDER BY created_at`,
          [enrolment],
        )
      ).rows,
    enrolment: async (id: string) =>
      (await c.query(`SELECT status, ended_on::text, status_reason, status_changed_by_user_id FROM programme_enrolments WHERE id = $1`, [id])).rows[0],
    audits: async (enrolment: string, action: string) =>
      (
        await c.query(`SELECT user_id, entity_type, metadata FROM audit_log WHERE entity_type = 'programme_enrolment' AND entity_id = $1 AND action = $2`, [
          enrolment,
          action,
        ])
      ).rows,
    sweep: async (cohort = c1) => Number((await c.query(`SELECT public.programme_completion_sweep($1, NULL) AS n`, [cohort])).rows[0].n),
    /** Submitted attempts are kept by design, so the rows go with the triggers off. */
    cleanup: async () => {
      await c.query(`SET session_replication_role = replica`);
      try {
        await c.query(`DELETE FROM enrolment_completions WHERE programme_id = $1`, [programme]);
        await c.query(`DELETE FROM completion_rule_items WHERE programme_id = $1`, [programme]);
        await c.query(`DELETE FROM completion_rules WHERE programme_id = $1`, [programme]);
        await c.query(`DELETE FROM rtt_attendance WHERE rtt_session_id IN (SELECT id FROM rtt_sessions WHERE programme_id = $1)`, [programme]);
        await c.query(`DELETE FROM enrolment_phases WHERE programme_id = $1`, [programme]);
        await c.query(`DELETE FROM assignment_submissions WHERE programme_id = $1`, [programme]);
        await f.cleanup();
      } finally {
        await c.query(`SET session_replication_role = origin`);
      }
    },
  };
  return w;
}

type World = Awaited<ReturnType<typeof world>>;
/** Her live automatic completion is not flagged, and no completion_lapsed row was written for her. */
async function notFlagged(w: World, e: string, what: string) {
  assert.equal((await w.completions(e))[0].lapsed_at, null, `${what}: flagged`);
  assert.deepEqual(await w.audits(e, "programme_enrolment.completion_lapsed"), [], what);
}
/** Flagged, with one completion_lapsed row for her. */
async function flagged(w: World, e: string, what: string) {
  assert.ok((await w.completions(e))[0].lapsed_at instanceof Date, `${what}: not flagged`);
  assert.equal((await w.audits(e, "programme_enrolment.completion_lapsed")).length, 1, what);
}

const sessionsOf = (r: StatusRow | undefined) => r && { required: r.sessions_required, held: r.sessions_held, attended: r.sessions_attended, met: r.met };

/**
 * A record keeps the items that counted for her when it was made (_post/027's
 * completion_rule_requirements, read in apply's own statement), and its lapse is decided by
 * completion_requirements_status over them, which reads only her own records. At the moment of
 * recording the two must count what completion_rule_status counts, for every enrolment and rule `st`
 * answers for: the same phases and tasks, and of the sessions the ones held (a recorded session was
 * held, so held is required). "Met" is the same too wherever every listed session that applies to her
 * was held -- always, when an attendance minimum is met -- or no minimum is set.
 */
async function assertCountedAlike(c: Client, st: (e: string, r: string) => StatusRow | undefined, enrolments: string[], rules: string[]) {
  for (const e of enrolments) {
    for (const rule of rules) {
      const want = st(e, rule);
      if (!want) continue;
      const { rows } = await c.query(
        `SELECT s.*, cr.min_attendance_pct AS pct FROM completion_rules cr,
                LATERAL public.completion_rule_requirements($1, cr.id, now()) AS q(req),
                LATERAL public.completion_requirements_status($1,
                  ARRAY(SELECT jsonb_array_elements_text(q.req -> 'phaseIds'))::uuid[],
                  ARRAY(SELECT jsonb_array_elements_text(q.req -> 'assignmentIds'))::uuid[],
                  ARRAY(SELECT jsonb_array_elements_text(q.req -> 'rttSessionIds'))::uuid[],
                  cr.min_attendance_pct) s
          WHERE cr.id = $2`,
        [e, rule],
      );
      assert.equal(rows.length, 1, `the recorded requirements of enrolment ${e} under rule ${rule}`);
      const { pct, ...got } = rows[0];
      const allHeld = want.sessions_held === want.sessions_required;
      assert.deepEqual(
        got,
        {
          sessions_required: want.sessions_held,
          sessions_held: want.sessions_held,
          sessions_attended: want.sessions_attended,
          phases_required: want.phases_required,
          phases_done: want.phases_done,
          tasks_required: want.tasks_required,
          tasks_done: want.tasks_done,
          met: allHeld || pct === 0 ? want.met : got.met,
        },
        `the recorded requirements count enrolment ${e} under rule ${rule} as the rule does`,
      );
      if (!allHeld && pct > 0) assert.equal(want.met, false, "a listed session still to be held blocks the rule, so nothing is recorded");
    }
  }
}

test("met: required sessions held and attended, in integers; cancelled, future and other cohorts' sessions", { skip }, async () => {
  await rolledBack(async (c) => {
    const w = await world(c, tag("cr-sessions"));
    const held: string[] = [];
    for (let i = 0; i < 7; i++) held.push(await w.session());
    const items = (k: number) => held.slice(0, k).map((session) => ({ session }));
    const five = await w.rule({ items: items(5) });
    const four = await w.rule({ items: items(4) });
    const seven = await w.rule({ items: items(7) });
    const attend = async (marks: string[]) => {
      const e = await w.enrol();
      for (const [i, m] of marks.entries()) await w.mark(held[i]!, e, m);
      return e;
    };
    const P = "present";
    const fourOfFive = await attend([P, P, P, P, "absent"]);
    const threeOfFour = await attend([P, P, P, "absent"]);
    const sixOfSeven = await attend([P, P, P, P, P, P, "absent"]);
    const fiveOfSeven = await attend([P, P, P, P, P]);
    const late = await attend([P, P, P, "late"]);
    const excused = await attend([P, P, P, "excused"]);
    const st = await w.status([fourOfFive, threeOfFour, sixOfSeven, fiveOfSeven, late, excused]);
    assert.deepEqual(sessionsOf(st(fourOfFive, five)), { required: 5, held: 5, attended: 4, met: true }, "4 of 5 is 80%");
    assert.deepEqual(sessionsOf(st(threeOfFour, four)), { required: 4, held: 4, attended: 3, met: false }, "3 of 4 is 75%");
    assert.deepEqual(sessionsOf(st(sixOfSeven, seven)), { required: 7, held: 7, attended: 6, met: true }, "80% of 7 sessions needs 6");
    assert.deepEqual(sessionsOf(st(fiveOfSeven, seven)), { required: 7, held: 7, attended: 5, met: false });
    assert.deepEqual(sessionsOf(st(late, four)), { required: 4, held: 4, attended: 4, met: true }, "late counts as attended");
    assert.deepEqual(sessionsOf(st(excused, four)), { required: 4, held: 4, attended: 3, met: false }, "excused counts as not attended");

    const cancelled = await w.session({ status: "cancelled" });
    const future = await w.session({ status: "scheduled", at: new Date(Date.now() + DAY) });
    const passed = await w.session({ status: "scheduled", at: new Date(Date.now() - 3_600_000) });
    const elsewhere = await w.session({ cohort: w.c2 });
    const withCancelled = await w.rule({ pct: 100, items: [{ session: held[0]! }, { session: cancelled }] });
    const withFuture = await w.rule({ pct: 50, items: [{ session: held[0]! }, { session: future }] });
    const withPassed = await w.rule({ pct: 100, items: [{ session: held[0]! }, { session: passed }] });
    const withElsewhere = await w.rule({ pct: 100, items: [{ session: held[0]! }, { session: elsewhere }] });
    const e = await w.enrol();
    await w.mark(held[0]!, e);
    await w.mark(future, e);
    await w.mark(passed, e);
    const st2 = await w.status([e]);
    assert.deepEqual(sessionsOf(st2(e, withCancelled)), { required: 1, held: 1, attended: 1, met: true }, "a cancelled session is not required");
    assert.deepEqual(sessionsOf(st2(e, withFuture)), { required: 2, held: 1, attended: 1, met: false }, "a session still to be held blocks, whatever the share");
    assert.deepEqual(sessionsOf(st2(e, withPassed)), { required: 2, held: 2, attended: 2, met: true }, "a scheduled session whose time passed was held");
    assert.deepEqual(sessionsOf(st2(e, withElsewhere)), { required: 1, held: 1, attended: 1, met: true }, "another cohort's session does not apply");
    await assertCountedAlike(c, st, [fourOfFive, threeOfFour, sixOfSeven, fiveOfSeven, late, excused], [five, four, seven]);
    await assertCountedAlike(c, st2, [e], [withCancelled, withFuture, withPassed, withElsewhere]);
  });
});

test("met: phases (exempt is done) and tasks (approved, or submitted when no review is needed; a closed task stays required)", { skip }, async () => {
  await rolledBack(async (c) => {
    const w = await world(c, tag("cr-items"));
    const [p1, p2] = [await w.phase(), await w.phase()];
    const phases = await w.rule({ pct: 0, items: [{ phase: p1 }, { phase: p2 }] });
    const phasesAt80 = await w.rule({ items: [{ phase: p1 }] });
    const onlyC2 = await w.rule({ pct: 0, cohort: w.c2, items: [{ phase: p1 }] });
    const exempt = await w.enrol();
    await w.phaseAs(exempt, p1, "completed");
    await w.phaseAs(exempt, p2, "exempt");
    const halfway = await w.enrol();
    await w.phaseAs(halfway, p1, "completed");
    await w.phaseAs(halfway, p2, "in_progress");
    const nothing = await w.enrol();

    const noReview = await w.task({ review: false });
    const review = await w.task();
    const elsewhere = await w.task({ cohort: w.c2 });
    const closing = await w.task();
    const tasks = await w.rule({ pct: 0, items: [{ task: noReview }, { task: review }, { task: elsewhere }] });
    const closed = await w.rule({ pct: 0, items: [{ task: closing }] });
    const empty = await w.rule({ items: [] });
    const emptyNoAttendance = await w.rule({ pct: 0, items: [] });
    const submitted = await w.enrol();
    await w.attempt(noReview, submitted);
    await w.attempt(review, submitted);
    const approved = await w.enrol();
    await w.attempt(noReview, approved);
    await w.approve(await w.attempt(review, approved));
    await w.approve(await w.attempt(closing, approved));
    await c.query(`UPDATE assignments SET active = false WHERE id = $1`, [closing]);

    const st = await w.status([exempt, halfway, nothing, submitted, approved]);
    const ph = (r: StatusRow | undefined) => r && { required: r.phases_required, done: r.phases_done, missing: r.missing_phase_ids, met: r.met };
    const tk = (r: StatusRow | undefined) => r && { required: r.tasks_required, done: r.tasks_done, missing: r.missing_assignment_ids, met: r.met };
    assert.deepEqual(ph(st(exempt, phases)), { required: 2, done: 2, missing: [], met: true }, "exempt counts as done");
    assert.deepEqual(ph(st(halfway, phases)), { required: 2, done: 1, missing: [p2], met: false });
    assert.deepEqual(ph(st(nothing, phases)), { required: 2, done: 0, missing: [p1, p2].sort(), met: false });
    assert.equal(st(exempt, phasesAt80)?.met, false, "an attendance share with no session to meet it is never met");
    assert.equal(st(exempt, onlyC2), undefined, "a rule for another cohort does not apply to her");

    assert.deepEqual(tk(st(submitted, tasks)), { required: 2, done: 1, missing: [review], met: false },
      "submitted counts when the task needs no review, not when it does; another cohort's task does not apply");
    assert.deepEqual(tk(st(approved, tasks)), { required: 2, done: 2, missing: [], met: true }, "approved counts");
    assert.deepEqual(tk(st(approved, closed)), { required: 1, done: 1, missing: [], met: true });
    assert.deepEqual(tk(st(submitted, closed)), { required: 1, done: 0, missing: [closing], met: false }, "a closed listed task stays required");
    for (const e of [exempt, approved]) {
      assert.equal(st(e, empty)?.met, false, "a rule with nothing in it completes nobody");
      assert.equal(st(e, emptyNoAttendance)?.met, false);
    }
    assert.deepEqual(await c.query(`SELECT * FROM public.completion_rule_status('{}'::uuid[], now())`).then((r) => r.rows), []);
    await assertCountedAlike(c, st, [exempt, halfway, nothing, submitted, approved], [phases, phasesAt80, onlyC2, tasks, closed, empty, emptyNoAttendance]);
  });
});

test("RTT: a cycle rule counts teacher-keyed marks, records beside the open enrolment, and never closes it", { skip }, async () => {
  await rolledBack(async (c) => {
    const t = tag("cr-rtt");
    const s = t.slice(-8);
    const id = async (sql: string, params: unknown[]) => (await c.query(sql, params)).rows[0].id as string;
    const district = await id(`INSERT INTO districts (name, code) VALUES ($1, $2) RETURNING id`, [`D ${t}`, `d${s}`]);
    const zone = await id(`INSERT INTO zones (district_id, name) VALUES ($1, $2) RETURNING id`, [district, `Z ${t}`]);
    const school = await id(`INSERT INTO schools (zone_id, name, code) VALUES ($1, $2, $3) RETURNING id`, [zone, `School ${t}`, `s${s}`]);
    // Active, so _post/024 enrols her in RTT-ALL in this same transaction.
    const teacher = await id(`INSERT INTO teachers (school_id, full_name) VALUES ($1, $2) RETURNING id`, [school, `Teacher ${t}`]);
    const enrolment = await id(`SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND programme_id = $2`, [teacher, RTT]);
    const admin = await id(`INSERT INTO users (id, email, name, role) VALUES (gen_random_uuid(), $1, 'Admin', 'programme_admin') RETURNING id`, [`pa.${t}@example.test`]);
    const phase = await id(`INSERT INTO phases (programme_id, label, sequence) VALUES ($1, $2, $3) RETURNING id`, [RTT, `RTT ${s}`, randomInt(100_000, 2_000_000_000)]);
    const term = await id(`INSERT INTO terms (phase_id, name, sequence) VALUES ($1, 'Term 1', 1) RETURNING id`, [phase]);
    const subject = await id(`INSERT INTO rtt_subjects (term_id, name) VALUES ($1, $2) RETURNING id`, [term, `Subject ${t}`]);
    const session = (seq: number) =>
      id(`INSERT INTO rtt_sessions (rtt_subject_id, sequence, title, status) VALUES ($1, $2, $3, 'held') RETURNING id`, [subject, seq, `Webinar ${seq} ${t}`]);
    const [s1, s2] = [await session(1), await session(2)];

    // Inserted active, so no activation sweep runs over every RTT teacher in this open transaction.
    const cycle = await id(
      `INSERT INTO completion_rules (programme_id, label, closes_enrolment, min_attendance_pct, active) VALUES ($1, $2, false, 100, true) RETURNING id`,
      [RTT, `Cycle ${t}`],
    );
    // The CHECKs: an RTT rule never closes the enrolment; an item is one thing.
    for (const [constraint, sql, params] of [
      ["completion_rules_rtt_cycle_check", `INSERT INTO completion_rules (programme_id, label, closes_enrolment) VALUES ($1, $2, true)`, [RTT, `Closing ${t}`]],
      ["completion_rule_items_one_kind", `INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id, phase_id) VALUES ($1, $2, $3, $4)`, [cycle, RTT, s1, phase]],
    ] as const) {
      await c.query("SAVEPOINT refusal");
      await assert.rejects(c.query(sql, [...params]), (e: PgError) => e.constraint === constraint, constraint);
      await c.query("ROLLBACK TO SAVEPOINT refusal");
    }
    for (const ss of [s1, s2]) await c.query(`INSERT INTO completion_rule_items (rule_id, programme_id, rtt_session_id) VALUES ($1, $2, $3)`, [cycle, RTT, ss]);
    for (const ss of [s1, s2]) {
      await c.query(`INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status, marked_by_user_id) VALUES ($1, $2, 'present', $3)`, [ss, teacher, admin]);
    }
    const [st] = (await c.query<StatusRow>(`SELECT * FROM public.completion_rule_status(ARRAY[$1::uuid], now()) WHERE rule_id = $2`, [enrolment, cycle])).rows;
    assert.deepEqual(sessionsOf(st), { required: 2, held: 2, attended: 2, met: true }, "her marks are keyed by teacher, the sessions by no cohort");
    await assertCountedAlike(c, (e, r) => (e === enrolment && r === cycle ? st : undefined), [enrolment], [cycle]);

    await c.query("SET CONSTRAINTS ALL IMMEDIATE"); // the commit's evaluation, inside this transaction
    const { rows } = await c.query(`SELECT rule_id, method, closed_enrolment FROM enrolment_completions WHERE enrolment_id = $1`, [enrolment]);
    assert.deepEqual(rows, [{ rule_id: cycle, method: "auto", closed_enrolment: false }]);
    const e = (await c.query(`SELECT status, ended_on FROM programme_enrolments WHERE id = $1`, [enrolment])).rows[0];
    assert.deepEqual(e, { status: "active", ended_on: null }, "RTT is continuing: the enrolment stays open");
    const audit = (await c.query(`SELECT entity_type, metadata FROM audit_log WHERE entity_id = $1 AND action = 'programme_enrolment.completed_automatically'`, [enrolment])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].metadata.closedEnrolment, false);
    assertDocumented("programme_enrolment.completed_automatically", audit[0]);
  });
});

test("with no rule active anywhere, a mark costs the trigger's one probe and evaluates nothing", { skip, timeout: 30_000 }, async (t) => {
  await withClient(async (c) => {
    const calls = async () => {
      const { rows } = await c.query(`SELECT pg_stat_get_xact_function_calls('public.completion_recheck()'::regprocedure) AS recheck,
                                             pg_stat_get_xact_function_calls('public.apply_programme_completion(uuid, boolean)'::regprocedure) AS apply`);
      return { recheck: Number(rows[0].recheck ?? 0), apply: Number(rows[0].apply ?? 0) };
    };
    // Another file may have a rule on: this needs a snapshot (REPEATABLE READ) in which none is.
    // One that keeps a rule on throughout (in a parallel run) leaves nothing to measure.
    for (let attempt = 0; ; attempt++) {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      try {
        await c.query("SET LOCAL track_functions = 'all'");
        if ((await c.query(`SELECT EXISTS (SELECT 1 FROM completion_rules WHERE active) AS busy`)).rows[0].busy) {
          if (attempt >= 80) {
            t.skip("another file kept a completion rule on for 20 seconds: the probe's cost was not measured");
            return;
          }
          await sleep(250);
          continue;
        }
        const w = await world(c, tag("cr-idle"));
        const session = await w.session();
        const rule = await w.rule({ pct: 100, items: [{ session }] });
        const e = await w.enrol();
        await w.mark(session, e);
        await c.query("SET CONSTRAINTS ALL IMMEDIATE");
        assert.deepEqual(await calls(), { recheck: 1, apply: 0 }, "the trigger ran, and no evaluation");
        assert.deepEqual(await w.completions(e), []);
        // The same write with the rule on: the probe is the only difference.
        await c.query("SET CONSTRAINTS ALL DEFERRED");
        await w.activate(rule);
        await c.query("SET CONSTRAINTS ALL IMMEDIATE");
        assert.ok((await calls()).apply >= 1);
        assert.equal((await w.enrolment(e)).status, "completed");
        return;
      } finally {
        await c.query("ROLLBACK");
      }
    }
  });
});

test("an active rule and the last write complete the enrolment at commit: the admin's attendance sheet, an approval, a phase", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-commit"));
    try {
      const [s1, s2] = [await w.session(), await w.session()];
      const task = await w.task();
      const [p1, p2] = [await w.phase(), await w.phase()];
      const closing = await w.rule({ pct: 100, items: [{ session: s1 }, { session: s2 }, { task }, { phase: p1 }] });
      const cycle = await w.rule({ closes: false, pct: 0, items: [{ phase: p2 }] });
      // Each one lacks one requirement.
      const byMark = await w.enrol();
      await w.mark(s1, byMark);
      await w.approve(await w.attempt(task, byMark));
      await w.phaseAs(byMark, p1, "completed");
      const byApproval = await w.enrol();
      await w.mark(s1, byApproval);
      await w.mark(s2, byApproval);
      const waiting = await w.attempt(task, byApproval);
      await w.phaseAs(byApproval, p1, "completed");
      const byPhase = await w.enrol();
      await w.mark(s1, byPhase);
      await w.mark(s2, byPhase);
      await w.approve(await w.attempt(task, byPhase));
      await w.phaseAs(byPhase, p1, "in_progress");
      const byCycle = await w.enrol();
      await w.activate(closing);
      await w.activate(cycle);
      for (const e of [byMark, byApproval, byPhase, byCycle]) assert.deepEqual(await w.completions(e), [], "nobody meets a rule yet");

      // The last mark, on the real attendance sheet, saved by an administrator (AP-D).
      signIn({ id: w.admin, role: "programme_admin" });
      const { saveAttendanceAction } = await import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");
      assert.deepEqual(await outcome(() => saveAttendanceAction(undefined, form({ rttSessionId: s2, intent: "save", [`status:${byMark}`]: "present" }))), {
        kind: "redirect",
        location: `/attendance/${s2}?saved=1`,
      });
      await w.approve(waiting);
      await w.phaseAs(byPhase, p1, "completed");
      await w.phaseAs(byCycle, p2, "completed");

      const evidence = { sessions: { required: 2, held: 2, attended: 2 }, phases: { required: 1, done: 1 }, tasks: { required: 1, done: 1 }, minAttendancePct: 100 };
      // The record also keeps what it was made under (_post/027): the rule's listed items, in uuid order.
      const requirements = { phaseIds: [p1], assignmentIds: [task], rttSessionIds: [s1, s2].sort() };
      for (const e of [byMark, byApproval, byPhase]) {
        const rows = await w.completions(e);
        assert.equal(rows.length, 1, "one record");
        const [r] = rows;
        assert.deepEqual(
          { rule: r.rule_id, method: r.method, closed: r.closed_enrolment, by: r.recorded_by_user_id, on: r.completed_on, evidence: r.evidence },
          { rule: closing, method: "auto", closed: true, by: null, on: istToday(), evidence: { ...evidence, requirements } },
        );
        assert.deepEqual(await w.enrolment(e), { status: "completed", ended_on: istToday(), status_reason: null, status_changed_by_user_id: null });
        const audit = await w.audits(e, "programme_enrolment.completed_automatically");
        assert.equal(audit.length, 1);
        assert.equal(audit[0].user_id, null, "the database wrote it");
        assert.deepEqual(audit[0].metadata, { ruleId: closing, closedEnrolment: true, evidence });
        assertDocumented("programme_enrolment.completed_automatically", audit[0]);
      }
      // A cycle rule records the completion and leaves the enrolment open.
      assert.deepEqual(
        (await w.completions(byCycle)).map((r) => [r.rule_id, r.method, r.closed_enrolment]),
        [[cycle, "auto", false]],
      );
      assert.deepEqual(await w.enrolment(byCycle), { status: "active", ended_on: null, status_reason: null, status_changed_by_user_id: null });
    } finally {
      await w.cleanup();
    }
  });
});

test("a rolled-back write records nothing; a paused enrolment and an administrator's own are never completed automatically", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-skips"));
    try {
      const s1 = await w.session();
      await w.rule({ pct: 100, items: [{ session: s1 }], active: true });
      const undone = await w.enrol();
      await c.query("BEGIN");
      await w.mark(s1, undone);
      await c.query("ROLLBACK");
      assert.deepEqual(await w.completions(undone), []);
      assert.equal((await w.enrolment(undone)).status, "active");
      await w.mark(s1, undone);
      assert.equal((await w.enrolment(undone)).status, "completed", "the same write, committed");

      const paused = await w.enrol({ status: "paused" });
      const own = await w.enrol({ user: await w.f.user("programme_admin", "learning-admin") });
      await w.mark(s1, paused);
      await w.mark(s1, own);
      assert.equal(await w.sweep(), 0);
      for (const e of [paused, own]) assert.deepEqual(await w.completions(e), []);
      assert.equal((await w.enrolment(own)).status, "active", "an administrator's own enrolment is completed by another administrator");
      // Resumed, she meets the rule at that commit.
      await c.query(`UPDATE programme_enrolments SET status = 'active', status_changed_at = now(), status_changed_by_user_id = $2 WHERE id = $1`, [paused, w.admin]);
      assert.equal((await w.enrolment(paused)).status, "completed");
      assert.equal((await w.completions(paused)).length, 1);
    } finally {
      await w.cleanup();
    }
  });
});

test("once per rule: the sweep twice adds nothing; two connections committing the last two marks record once", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-once"));
    const a = await connect();
    const b = await connect();
    try {
      const [s1, s2] = [await w.session(), await w.session()];
      await w.rule({ closes: false, pct: 100, cohort: w.c1, items: [{ session: s1 }, { session: s2 }], active: true });
      const e = await w.enrol();
      await w.mark(s1, e);
      await w.mark(s2, e);
      assert.equal((await w.completions(e)).length, 1);
      assert.equal(await w.sweep(), 0);
      assert.equal(await w.sweep(), 0);
      assert.equal((await w.completions(e)).length, 1, "she stays open under a cycle rule, and it is recorded once");

      const [s3, s4] = [await w.session({ cohort: w.c2 }), await w.session({ cohort: w.c2 })];
      await w.rule({ pct: 100, cohort: w.c2, items: [{ session: s3 }, { session: s4 }], active: true });
      // One after the other: each holds the enrolment (a mark share-locks it) until it commits.
      const x = await w.enrol({ cohort: w.c2 });
      await a.query("BEGIN");
      await w.mark(s3, x, "present", a);
      await b.query("BEGIN");
      await w.mark(s4, x, "present", b);
      await within(a.query("COMMIT"), "the first commit");
      assert.deepEqual(await w.completions(x), []);
      await b.query("COMMIT");
      assert.equal((await w.completions(x)).length, 1, "the second commit sees both marks");
      // At the same instant: each skips the enrolment the other holds; the sweep then records it, once.
      const y = await w.enrol({ cohort: w.c2 });
      await a.query("BEGIN");
      await w.mark(s3, y, "present", a);
      await b.query("BEGIN");
      await w.mark(s4, y, "present", b);
      await within(Promise.all([a.query("COMMIT"), b.query("COMMIT")]), "two commits at once");
      assert.ok((await w.completions(y)).length <= 1);
      await w.sweep(w.c2);
      assert.equal((await w.completions(y)).length, 1);
      assert.equal((await w.enrolment(y)).status, "completed");
    } finally {
      await a.end().catch(() => undefined);
      await b.end().catch(() => undefined);
      await w.cleanup();
    }
  });
});

test("no deadlock: an approval commits while a mark on the same enrolment is held open, and the mark's commit completes her", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-locks"));
    const a = await connect();
    const b = await connect();
    try {
      const s1 = await w.session();
      const task = await w.task();
      await w.rule({ pct: 100, items: [{ session: s1 }, { task }], active: true });
      const x = await w.enrol();
      const attempt = await w.attempt(task, x);
      await a.query("BEGIN");
      await w.mark(s1, x, "present", a); // holds x FOR SHARE (_post/022) until it ends
      await b.query("BEGIN");
      await w.approve(attempt, b);
      await within(b.query("COMMIT"), "the approval's commit, behind the open mark,");
      assert.deepEqual(await w.completions(x), []);
      await a.query("COMMIT");
      const rows = await w.completions(x);
      assert.deepEqual(rows.map((r) => r.method), ["auto"], "neither aborted, and the mark's commit saw the approval");
      assert.equal((await w.enrolment(x)).status, "completed");
    } finally {
      await a.end().catch(() => undefined);
      await b.end().catch(() => undefined);
      await w.cleanup();
    }
  });
});

test("lapses: a correction flags an automatic completion and never undoes it; met again clears it; a changed rule flags nobody", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-lapse"));
    try {
      const [s1, s2] = [await w.session(), await w.session()];
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ session: s1 }, { session: s2 }], active: true });
      const e = await w.enrol();
      await w.mark(s1, e);
      await w.mark(s2, e);
      assert.equal((await w.enrolment(e)).status, "completed");
      const figures = (attended: number) => ({ sessions: { required: 2, held: 2, attended }, phases: { required: 0, done: 0 }, tasks: { required: 0, done: 0 }, minAttendancePct: 100 });

      await w.mark(s2, e, "absent"); // the administrator corrects a mark
      let [r] = await w.completions(e);
      assert.ok(r.lapsed_at instanceof Date, "flagged as lapsed");
      assert.equal(r.revoked_at, null);
      assert.equal((await w.enrolment(e)).status, "completed", "and never undone");
      let lapsed = await w.audits(e, "programme_enrolment.completion_lapsed");
      assert.equal(lapsed.length, 1);
      assert.equal(lapsed[0].user_id, null);
      assert.deepEqual(lapsed[0].metadata, { ruleId: rule, figures: figures(1) });
      assertDocumented("programme_enrolment.completion_lapsed", lapsed[0]);
      await w.mark(s2, e, "excused"); // still not met: no second row
      lapsed = await w.audits(e, "programme_enrolment.completion_lapsed");
      assert.equal(lapsed.length, 1);

      await w.mark(s2, e, "present");
      [r] = await w.completions(e);
      assert.equal(r.lapsed_at, null, "met again");
      const restored = await w.audits(e, "programme_enrolment.completion_restored");
      assert.equal(restored.length, 1);
      assert.deepEqual(restored[0].metadata, { ruleId: rule, figures: figures(2) });
      assertDocumented("programme_enrolment.completion_restored", restored[0]);

      // A cycle rule (she stays open, so the sweep reaches her) turned off, given another
      // session she missed, and turned on again: neither the activation nor the sweep flags her.
      const [t1, t2] = [await w.session({ cohort: w.c2 }), await w.session({ cohort: w.c2 })];
      const cycle = await w.rule({ closes: false, pct: 100, cohort: w.c2, items: [{ session: t1 }], active: true });
      const y = await w.enrol({ cohort: w.c2 });
      await w.mark(t1, y);
      assert.equal((await w.completions(y)).length, 1);
      await w.activate(cycle, false);
      await w.item(cycle, { session: t2 });
      await w.activate(cycle);
      await w.sweep(w.c2);
      const [kept] = await w.completions(y);
      assert.equal(kept.lapsed_at, null);
      assert.deepEqual(await w.audits(y, "programme_enrolment.completion_lapsed"), []);
    } finally {
      await w.cleanup();
    }
  });
});

test("lapses: a correction is flagged while another transaction holds the enrolment, a sweep or another writer's open mark", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-lapse-held"));
    const s = await connect();
    try {
      // A cycle rule keeps her open, so the sweep holds her. A phase row locks no enrolment for
      // the sweep to make it wait (KEY SHARE at most): the correction commits while the sweep is open.
      const p1 = await w.phase();
      await w.rule({ closes: false, pct: 0, cohort: w.c1, items: [{ phase: p1 }], active: true });
      const e = await w.enrol();
      await w.phaseAs(e, p1, "completed");
      assert.equal((await w.completions(e)).length, 1);
      await s.query("BEGIN");
      await s.query(`SELECT public.programme_completion_sweep($1, NULL)`, [w.c1]);
      await within(w.phaseAs(e, p1, "in_progress"), "the correction");
      assert.ok((await w.completions(e))[0].lapsed_at instanceof Date, "flagged though the sweep holds her");
      assert.equal((await w.audits(e, "programme_enrolment.completion_lapsed")).length, 1);
      await s.query("COMMIT");
      assert.ok((await w.completions(e))[0].lapsed_at instanceof Date, "and the sweep's commit leaves the flag");

      // A closing rule: the completed enrolment is held FOR SHARE by another sheet's open mark (_post/022).
      const [s1, other] = [await w.session({ cohort: w.c2 }), await w.session({ cohort: w.c2 })];
      await w.rule({ pct: 100, cohort: w.c2, items: [{ session: s1 }], active: true });
      const x = await w.enrol({ cohort: w.c2 });
      await w.mark(s1, x);
      assert.equal((await w.enrolment(x)).status, "completed");
      await s.query("BEGIN");
      await w.mark(other, x, "present", s);
      await within(w.mark(s1, x, "absent"), "the correction");
      assert.ok((await w.completions(x))[0].lapsed_at instanceof Date, "flagged though another writer holds her");
      await within(w.mark(s1, x, "present"), "the correction back");
      assert.equal((await w.completions(x))[0].lapsed_at, null, "and cleared");
      assert.equal((await w.audits(x, "programme_enrolment.completion_restored")).length, 1);
      await s.query("ROLLBACK");
    } finally {
      await s.end().catch(() => undefined);
      await w.cleanup();
    }
  });
});

test("L-14: a lapse no write could see -- the sweep recorded her while a correction committed -- is flagged by the next sweep, under the recorded requirements only", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-lost-lapse"));
    const s = await connect();
    try {
      // Met once a session still to come is behind us: only a sweep records it (no write announces time).
      const p1 = await w.phase();
      const s1 = await w.session({ status: "scheduled", at: new Date(Date.now() + DAY) });
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ phase: p1 }, { session: s1 }], active: true });
      const e = await w.enrol();
      const kept = await w.enrol();
      for (const id of [e, kept]) {
        await w.phaseAs(id, p1, "completed");
        await w.mark(s1, id);
      }
      assert.deepEqual(await w.completions(e), []);

      // The session's time passes inside the sweep's transaction (so no other file's sweep records
      // her first). The sweep records her and holds the record. A phase correction takes no lock
      // the sweep holds, so it commits first, and its own check cannot see that record. Both
      // commit: a live completion the evidence no longer meets.
      await s.query("BEGIN");
      await s.query(`UPDATE rtt_sessions SET scheduled_at = now() - interval '1 hour' WHERE id = $1`, [s1]);
      await s.query(`SELECT public.programme_completion_sweep($1, NULL)`, [w.c1]);
      await within(w.phaseAs(e, p1, "in_progress"), "the correction");
      await s.query("COMMIT");
      let [r] = await w.completions(e);
      assert.equal(r.method, "auto");
      assert.equal(r.lapsed_at, null, "the lapse was lost");
      assert.equal((await w.enrolment(e)).status, "completed");
      assert.deepEqual(await w.audits(e, "programme_enrolment.completion_lapsed"), []);

      // The next sweep (the worker's, nightly) flags it, and only flags it.
      assert.equal(await w.sweep(), 0);
      [r] = await w.completions(e);
      assert.ok(r.lapsed_at instanceof Date, "flagged");
      assert.equal(r.revoked_at, null);
      assert.equal((await w.enrolment(e)).status, "completed", "and never undone");
      const lapsed = await w.audits(e, "programme_enrolment.completion_lapsed");
      assert.equal(lapsed.length, 1);
      assert.equal(lapsed[0].user_id, null);
      const figures = (done: number) => ({ sessions: { required: 1, held: 1, attended: 1 }, phases: { required: 1, done }, tasks: { required: 0, done: 0 }, minAttendancePct: 100 });
      assert.deepEqual(lapsed[0].metadata, { ruleId: rule, figures: figures(0) });
      assertDocumented("programme_enrolment.completion_lapsed", lapsed[0]);
      await w.sweep();
      assert.equal((await w.audits(e, "programme_enrolment.completion_lapsed")).length, 1, "a second sweep adds nothing");
      // Met again: her own correction clears it, as before.
      await w.phaseAs(e, p1, "completed");
      assert.equal((await w.completions(e))[0].lapsed_at, null);

      // A changed rule flags nobody completed under the old one: turned off, given a task she has
      // not done, turned on again.
      assert.equal((await w.completions(kept)).length, 1, "the sweep recorded her too");
      await w.activate(rule, false);
      await w.item(rule, { task: await w.task() });
      await w.activate(rule);
      await w.sweep();
      assert.equal((await w.completions(kept))[0].lapsed_at, null);
      assert.deepEqual(await w.audits(kept, "programme_enrolment.completion_lapsed"), []);

      // Each guard on its own, for one completed at 1 of 2 sessions at 50%: a higher minimum
      // (the same items and counts), then one session fewer (the one she attended, so 0 of 1).
      const [a, b] = [await w.session({ cohort: w.c2 }), await w.session({ cohort: w.c2 })];
      const half = await w.rule({ pct: 50, cohort: w.c2, items: [{ session: a }, { session: b }], active: true });
      const k2 = await w.enrol({ cohort: w.c2 });
      await w.mark(b, k2, "absent");
      await w.mark(a, k2);
      assert.equal((await w.completions(k2)).length, 1, "met at 1 of 2");
      for (const change of [
        `UPDATE completion_rules SET min_attendance_pct = 100, updated_at = now() WHERE id = $1`,
        `UPDATE completion_rules SET min_attendance_pct = 50, updated_at = now() WHERE id = $1`,
        `DELETE FROM completion_rule_items WHERE rule_id = $1 AND rtt_session_id = '${a}'`,
      ]) {
        await w.activate(half, false);
        await c.query(change, [half]);
        await w.activate(half);
        await w.sweep(w.c2);
        assert.equal((await w.completions(k2))[0].lapsed_at, null, change);
      }
      assert.deepEqual(await w.audits(k2, "programme_enrolment.completion_lapsed"), []);
      assert.equal((await w.status([k2]))(k2, half)?.met, false, "and the changed rule is not met");
    } finally {
      await s.end().catch(() => undefined);
      await w.cleanup();
    }
  });
});

test("a changed rule flags nobody completed under the old one at her next write either, and a loss under the rule she was recorded on still is (gate-9 completion#0)", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-changed-write"));
    /** Not flagged, and no completion_lapsed row for her. */
    const notFlagged = async (e: string, what: string) => {
      assert.equal((await w.completions(e))[0].lapsed_at, null, `${what}: flagged under a rule she was not recorded on`);
      assert.deepEqual(await w.audits(e, "programme_enrolment.completion_lapsed"), [], what);
    };
    const flagged = async (e: string, what: string) => {
      assert.ok((await w.completions(e))[0].lapsed_at instanceof Date, `${what}: not flagged`);
      assert.equal((await w.audits(e, "programme_enrolment.completion_lapsed")).length, 1, what);
    };
    try {
      // An item added: completed at phase A and session S1; turned off, given phase B, turned on.
      const [pa, pb, pc] = [await w.phase(), await w.phase(), await w.phase()];
      const s1 = await w.session();
      const rule = await w.rule({ pct: 100, cohort: w.c1, items: [{ phase: pa }, { session: s1 }], active: true });
      const e = await w.enrol();
      await w.phaseAs(e, pa, "completed");
      await w.mark(s1, e);
      assert.equal((await w.enrolment(e)).status, "completed");
      await w.activate(rule, false);
      await w.item(rule, { phase: pb });
      await w.activate(rule);
      await notFlagged(e, "the activation");
      // Writes to her evidence the old rule still counts as met, each committed on its own: the
      // deferred trigger evaluates her at each commit.
      await w.phaseAs(e, pc, "completed");
      await notFlagged(e, "a phase the rule does not list");
      await w.mark(s1, e, "late");
      await notFlagged(e, "a mark corrected to late");
      await c.query(`UPDATE enrolment_phases SET completed_on = completed_on - 1, updated_at = now() WHERE enrolment_id = $1 AND phase_id = $2`, [e, pa]);
      await notFlagged(e, "a new completed_on date on the listed phase");
      assert.equal((await w.status([e]))(e, rule)?.met, false, "though the changed rule is not met");

      // Control, the same rule: one completed under it as it is now loses a phase at a write.
      const f = await w.enrol();
      for (const p of [pa, pb]) await w.phaseAs(f, p, "completed");
      await w.mark(s1, f);
      assert.equal((await w.enrolment(f)).status, "completed");
      await w.phaseAs(f, pb, "in_progress");
      await flagged(f, "a phase lost under the rule she was recorded on");

      // A higher minimum: completed at 1 of 2 sessions at 50%; turned off, raised to 100%, turned on.
      const [a, b] = [await w.session({ cohort: w.c2 }), await w.session({ cohort: w.c2 })];
      const half = await w.rule({ pct: 50, cohort: w.c2, items: [{ session: a }, { session: b }], active: true });
      const k = await w.enrol({ cohort: w.c2 });
      await w.mark(b, k, "absent");
      await w.mark(a, k);
      assert.equal((await w.enrolment(k)).status, "completed");
      await w.activate(half, false);
      await c.query(`UPDATE completion_rules SET min_attendance_pct = 100, updated_at = now() WHERE id = $1`, [half]);
      await w.activate(half);
      await w.phaseAs(k, pc, "completed");
      await notFlagged(k, "a phase the rule does not list, at 100%");
      await w.mark(a, k, "late");
      await notFlagged(k, "a mark corrected to late, at 100%");
      await w.mark(b, k, "excused");
      await notFlagged(k, "the missed session excused, at 100%");
      assert.equal((await w.status([k]))(k, half)?.met, false, "though the changed rule is not met");

      // Control: completed at 100% after the change, then a mark corrected to absent.
      const m = await w.enrol({ cohort: w.c2 });
      await w.mark(a, m);
      await w.mark(b, m);
      assert.equal((await w.enrolment(m)).status, "completed");
      await w.mark(b, m, "absent");
      await flagged(m, "a session lost at the minimum she was recorded at");

      // The sweep decides as the writes do: it flags neither, and keeps both real flags.
      await w.sweep(w.c1);
      await w.sweep(w.c2);
      await notFlagged(e, "the sweep");
      await notFlagged(k, "the sweep");
      await flagged(f, "the sweep");
      await flagged(m, "the sweep");
    } finally {
      await w.cleanup();
    }
  });
});

test("a record keeps the requirements it was made under: an item edited in place, moved in from another rule, or deleted and another added flags nobody, and a loss under them still is", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-kept"));
    try {
      const [pa, pb, pc, pd] = [await w.phase(), await w.phase(), await w.phase(), await w.phase()];
      const c3 = await w.f.row("cohorts", { programme_id: w.programme, code: "C3", label: `C3 ${w.t}` });
      // One closing rule per cohort, each listing phase A only, and one learner completed under each.
      const inPlace = await w.rule({ pct: 0, cohort: w.c1, items: [{ phase: pa }], active: true });
      const movedTo = await w.rule({ pct: 0, cohort: w.c2, items: [{ phase: pa }], active: true });
      const movedFrom = await w.rule({ pct: 0, cohort: w.c2, closes: false, items: [{ phase: pd }] });
      const readded = await w.rule({ pct: 0, cohort: c3, items: [{ phase: pa }], active: true });
      const [e, y, z] = [await w.enrol(), await w.enrol({ cohort: w.c2 }), await w.enrol({ cohort: c3 })];
      for (const id of [e, y, z]) {
        await w.phaseAs(id, pa, "completed");
        assert.equal((await w.enrolment(id)).status, "completed");
      }

      // Each turned off and changed to list one other phase she has not done -- the same counts, and
      // for the first two no item newer than her record -- then turned on again. The grid allows each
      // while the rule is off (admin-completion-rules), and so do its CSV and raw SQL.
      await w.activate(inPlace, false);
      await c.query(`UPDATE completion_rule_items SET phase_id = $2 WHERE rule_id = $1`, [inPlace, pb]);
      await w.activate(inPlace);
      await w.activate(movedTo, false);
      await c.query(`DELETE FROM completion_rule_items WHERE rule_id = $1`, [movedTo]);
      await c.query(`UPDATE completion_rule_items SET rule_id = $2 WHERE rule_id = $1`, [movedFrom, movedTo]);
      await w.activate(movedTo);
      await w.activate(readded, false);
      await c.query(`DELETE FROM completion_rule_items WHERE rule_id = $1`, [readded]);
      await w.item(readded, { phase: pb });
      await w.activate(readded);

      for (const [id, rule, cohort, what] of [
        [e, inPlace, w.c1, "an item edited in place"],
        [y, movedTo, w.c2, "an item moved in from another rule"],
        [z, readded, c3, "an item deleted and another added"],
      ] as const) {
        assert.equal((await w.status([id]))(id, rule)?.met, false, `${what}: the rule as it is now is not met`);
        await notFlagged(w, id, `${what}: the activation`);
        await w.phaseAs(id, pc, "completed");
        await notFlagged(w, id, `${what}: a write to her evidence`);
        await w.sweep(cohort);
        await notFlagged(w, id, `${what}: the sweep`);
        // Her own correction under the rule she was recorded on (the rule as it is now not met either).
        await w.phaseAs(id, pa, "in_progress");
        await flagged(w, id, `${what}: phase A lost`);
        await w.sweep(cohort);
        await flagged(w, id, `${what}: the sweep after it`);
        assert.deepEqual((await w.completions(id))[0].evidence.requirements, { phaseIds: [pa], assignmentIds: [], rttSessionIds: [] });
      }
    } finally {
      await w.cleanup();
    }
  });
});

test("a correction is flagged under the requirements she was recorded on after a listed session was cancelled or the rule changed, at the write and by the sweep; met as the rule is now clears it", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-recorded"));
    const figures = ([required, held, attended]: number[], pct: number) => ({
      sessions: { required, held, attended },
      phases: { required: 0, done: 0 },
      tasks: { required: 0, done: 0 },
      minAttendancePct: pct,
    });
    const lapsedAs = async (e: string) => (await w.audits(e, "programme_enrolment.completion_lapsed")).map((a) => a.metadata);
    /** Cleared, with one completion_restored row the database wrote. */
    const restoredAs = async (e: string) => {
      assert.equal((await w.completions(e))[0].lapsed_at, null, "cleared");
      const rows = await w.audits(e, "programme_enrolment.completion_restored");
      assert.deepEqual(rows.map((r) => r.user_id), [null]);
      return rows[0].metadata;
    };
    try {
      // A listed session cancelled while the rule stays on (the sessions grid allows it, with a reason).
      const [s1, s2, s3] = [await w.session(), await w.session(), await w.session()];
      const cancelled = await w.rule({ pct: 100, cohort: w.c1, items: [{ session: s1 }, { session: s2 }, { session: s3 }], active: true });
      const e = await w.enrol();
      for (const s of [s1, s2, s3]) await w.mark(s, e);
      assert.equal((await w.enrolment(e)).status, "completed");
      await c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'Road closed' WHERE id = $1`, [s3]);
      await w.sweep(w.c1);
      await notFlagged(w, e, "a listed session cancelled: 3 of the 3 held when she was recorded is still met");
      await w.mark(s1, e, "absent");
      await flagged(w, e, "a mark corrected after the cancellation");
      // Judged over the sessions she was recorded on, the cancelled one included: 2 of 3.
      assert.deepEqual(await lapsedAs(e), [{ ruleId: cancelled, figures: figures([3, 3, 2], 100) }]);
      await w.sweep(w.c1);
      await flagged(w, e, "the sweep after it");
      // The minimum lowered while off: met as the rule is now, so turning it on clears the flag.
      await w.activate(cancelled, false);
      await c.query(`UPDATE completion_rules SET min_attendance_pct = 50, updated_at = now() WHERE id = $1`, [cancelled]);
      await w.activate(cancelled);
      assert.deepEqual(await restoredAs(e), { ruleId: cancelled, figures: figures([2, 2, 1], 50) });

      // The rule changed (a session added while off), then a correction that breaks the rule she was recorded on.
      const [t1, t2] = [await w.session({ cohort: w.c2 }), await w.session({ cohort: w.c2 })];
      const changed = await w.rule({ pct: 100, cohort: w.c2, items: [{ session: t1 }], active: true });
      const y = await w.enrol({ cohort: w.c2 });
      await w.mark(t1, y);
      assert.equal((await w.enrolment(y)).status, "completed");
      await w.activate(changed, false);
      await w.item(changed, { session: t2 });
      await w.activate(changed);
      await w.mark(t2, y);
      await notFlagged(w, y, "the rule changed");
      await w.mark(t1, y, "absent");
      await flagged(w, y, "a mark corrected under the changed rule: 0 of the 1 session she was recorded on");
      assert.deepEqual(await lapsedAs(y), [{ ruleId: changed, figures: figures([1, 1, 0], 100) }]);
      await w.sweep(w.c2);
      await flagged(w, y, "the sweep after it");
      // The lost session taken off the rule while off: met as the rule is now, so turning it on clears it.
      await w.activate(changed, false);
      await c.query(`DELETE FROM completion_rule_items WHERE rule_id = $1 AND rtt_session_id = $2`, [changed, t1]);
      await w.activate(changed);
      assert.deepEqual(await restoredAs(y), { ruleId: changed, figures: figures([1, 1, 1], 100) });
    } finally {
      await w.cleanup();
    }
  });
});

test("a listed session cancelled, set back to held or moved later after her completion flags nobody, at the activation, an unrelated write or the sweep; her own correction still is", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-session-edit"));
    const cancel = (s: string) => c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'Recorded on the wrong day' WHERE id = $1`, [s]);
    /** Neither the rule turned off and on, a mark on a session no rule lists, nor the sweep flags any of them. */
    const noneFlagged = async (rule: string, cohort: string, people: string[], what: string) => {
      await w.activate(rule, false);
      await w.activate(rule);
      for (const e of people) await notFlagged(w, e, `${what}: the activation`);
      await w.mark(await w.session({ cohort }), people[0]!);
      await notFlagged(w, people[0]!, `${what}: a mark on a session no rule lists`);
      await w.sweep(cohort);
      for (const e of people) await notFlagged(w, e, `${what}: the sweep`);
    };
    const completed = async (e: string) => assert.equal((await w.enrolment(e)).status, "completed");
    try {
      const c3 = await w.f.row("cohorts", { programme_id: w.programme, code: "C3", label: `C3 ${w.t}` });
      const c4 = await w.f.row("cohorts", { programme_id: w.programme, code: "C4", label: `C4 ${w.t}` });

      // An 80% rule lists five sessions; two learners attend four of them (80%) and are completed.
      const s: string[] = [];
      for (let i = 0; i < 5; i++) s.push(await w.session());
      const r80 = await w.rule({ pct: 80, cohort: w.c1, items: s.map((session) => ({ session })), active: true });
      const [p1, p2] = [await w.enrol(), await w.enrol()];
      for (const e of [p1, p2]) {
        await w.mark(s[4]!, e, "absent");
        for (const x of s.slice(0, 4)) await w.mark(x, e);
        await completed(e);
      }
      // The administrator cancels the fourth, which both attended, while the rule stays on.
      await cancel(s[3]!);
      assert.equal((await w.status([p2]))(p2, r80)?.met, false, "the rule as it is now: 3 of 4");
      await noneFlagged(r80, w.c1, [p1, p2], "an attended listed session cancelled");
      // Her own correction, judged over the five sessions held when she was recorded: 3 of 5.
      await w.mark(s[0]!, p1, "absent");
      await flagged(w, p1, "a mark corrected after the cancellation");
      assert.deepEqual((await w.audits(p1, "programme_enrolment.completion_lapsed")).map((a) => a.metadata), [
        { ruleId: r80, figures: { sessions: { required: 5, held: 5, attended: 3 }, phases: { required: 0, done: 0 }, tasks: { required: 0, done: 0 }, minAttendancePct: 80 } },
      ]);
      await notFlagged(w, p2, "and nobody else");

      // A 100% rule lists one session; she attends it and is completed; it is then cancelled, so the
      // rule as it is now has nothing left to meet.
      const t1 = await w.session({ cohort: w.c2 });
      const one = await w.rule({ pct: 100, cohort: w.c2, items: [{ session: t1 }], active: true });
      const p3 = await w.enrol({ cohort: w.c2 });
      await w.mark(t1, p3);
      await completed(p3);
      await cancel(t1);
      await noneFlagged(one, w.c2, [p3], "her only listed session cancelled");

      // A 100% rule lists three sessions, one of them cancelled; she attends the other two and is
      // completed at 2 of 2. The cancelled one is then set back to held (it did take place).
      const u = [await w.session({ cohort: c3 }), await w.session({ cohort: c3 }), await w.session({ cohort: c3, status: "cancelled" })];
      const back = await w.rule({ pct: 100, cohort: c3, items: u.map((session) => ({ session })), active: true });
      const p4 = await w.enrol({ cohort: c3 });
      for (const x of u.slice(0, 2)) await w.mark(x, p4);
      await completed(p4);
      assert.deepEqual((await w.completions(p4))[0].evidence.requirements.rttSessionIds, u.slice(0, 2).sort(), "the sessions held when she was recorded");
      await c.query(`UPDATE rtt_sessions SET status = 'held', cancelled_at = NULL, cancel_reason = NULL WHERE id = $1`, [u[2]]);
      assert.equal((await w.status([p4]))(p4, back)?.met, false, "the rule as it is now: 2 of 3");
      await noneFlagged(back, c3, [p4], "a cancelled listed session set back to held");

      // A 100% rule lists a session scheduled an hour ago, so held; she attends it and is completed.
      // It is then moved a week later.
      const v1 = await w.session({ cohort: c4, status: "scheduled", at: new Date(Date.now() - 3_600_000) });
      const moved = await w.rule({ pct: 100, cohort: c4, items: [{ session: v1 }], active: true });
      const p5 = await w.enrol({ cohort: c4 });
      await w.mark(v1, p5);
      await completed(p5);
      await c.query(`UPDATE rtt_sessions SET scheduled_at = now() + interval '7 days' WHERE id = $1`, [v1]);
      assert.equal((await w.status([p5]))(p5, moved)?.met, false, "the rule as it is now: the session is still to be held");
      await noneFlagged(moved, c4, [p5], "an attended listed session moved later");
      // Her own correction still is flagged: 0 of the 1 session she was recorded on.
      await w.mark(v1, p5, "absent");
      await flagged(w, p5, "the moved session's mark corrected");
    } finally {
      await w.cleanup();
    }
  });
});

test("a record committed by a writer whose transaction began before an item it was made under: a later loss is still flagged", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-race"));
    const writer = await connect();
    try {
      const [pa, pb] = [await w.phase(), await w.phase()];
      const rule = await w.rule({ pct: 0, cohort: w.c1, items: [{ phase: pa }], active: true });
      const e = await w.enrol();
      // A long writer (a CSV import, say) begins; meanwhile the admin turns the rule off, adds phase B, and turns it on.
      await writer.query("BEGIN");
      await writer.query("SELECT 1");
      await w.activate(rule, false);
      await w.item(rule, { phase: pb });
      await w.activate(rule);
      // The writer completes both phases and commits: she is recorded under {A, B}, stamped with its earlier start.
      await w.phaseAs(e, pa, "completed", writer);
      await w.phaseAs(e, pb, "completed", writer);
      await writer.query("COMMIT");
      const { rows } = await c.query(
        `SELECT c.created_at < i.created_at AS older FROM enrolment_completions c, completion_rule_items i
          WHERE c.enrolment_id = $1 AND i.rule_id = $2 AND i.phase_id = $3`,
        [e, rule, pb],
      );
      assert.deepEqual(rows, [{ older: true }], "the record is older than an item it was made under");
      await w.phaseAs(e, pb, "in_progress");
      await flagged(w, e, "phase B lost");
      await w.sweep(w.c1);
      await flagged(w, e, "the sweep after it");
      assert.deepEqual((await w.completions(e))[0].evidence.requirements, { phaseIds: [pa, pb].sort(), assignmentIds: [], rttSessionIds: [] });
    } finally {
      await writer.end().catch(() => undefined);
      await w.cleanup();
    }
  });
});

test("a record made before requirements were kept (on no released database) is flagged only under an unchanged rule: no item newer than it, the same counts and minimum", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-legacy"));
    try {
      const [pa, pb] = [await w.phase(), await w.phase()];
      const rule = await w.rule({ pct: 0, cohort: w.c1, items: [{ phase: pa }], active: true });
      const [e, k] = [await w.enrol(), await w.enrol()];
      for (const id of [e, k]) await w.phaseAs(id, pa, "completed");
      // As _post/025 wrote a record: the figures only.
      await c.query(`UPDATE enrolment_completions SET evidence = evidence - 'requirements' WHERE enrolment_id = ANY ($1::uuid[])`, [[e, k]]);

      // The rule unchanged: a correction flags it, and met again clears it.
      await w.phaseAs(e, pa, "in_progress");
      await flagged(w, e, "a correction under the unchanged rule");
      await w.phaseAs(e, pa, "completed");
      assert.equal((await w.completions(e))[0].lapsed_at, null, "met again");

      // Phase A's item deleted and phase B's added while off: the same counts and minimum, so only the
      // newer item says the rule changed, and what the record was made under is not known.
      await w.activate(rule, false);
      await c.query(`DELETE FROM completion_rule_items WHERE rule_id = $1`, [rule]);
      await w.item(rule, { phase: pb });
      await w.activate(rule);
      await notFlagged(w, k, "the activation");
      await w.phaseAs(k, pa, "in_progress");
      await notFlagged(w, k, "a write");
      await w.sweep(w.c1);
      await notFlagged(w, k, "the sweep");
    } finally {
      await w.cleanup();
    }
  });
});

test("reopening a completed enrolment from the grid revokes the record that closed it, and automatic completion never records that rule again", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-reopen"));
    try {
      const s1 = await w.session();
      const rule = await w.rule({ pct: 100, items: [{ session: s1 }], active: true });
      const e = await w.enrol();
      await w.mark(s1, e);
      const [done] = await w.completions(e);
      assert.equal((await w.enrolment(e)).status, "completed");

      // The data table's Status column (a fresh reason required there, RG1).
      await c.query(
        `UPDATE programme_enrolments SET status = 'active', ended_on = NULL, status_reason = $2, status_changed_at = now(),
                status_changed_by_user_id = $3, updated_at = now() WHERE id = $1`,
        [e, "Recorded by mistake", w.admin],
      );
      const [revoked] = await w.completions(e);
      assert.ok(revoked.revoked_at instanceof Date);
      assert.deepEqual([revoked.revoked_by_user_id, revoked.revoke_reason], [w.admin, "Recorded by mistake"]);
      const audit = await w.audits(e, "programme_enrolment.completion_revoked");
      assert.equal(audit.length, 1);
      assert.equal(audit[0].user_id, w.admin, "whoever changed the status");
      assert.deepEqual(audit[0].metadata, { completionId: done.id, ruleId: rule, reopened: true });
      assertDocumented("programme_enrolment.completion_revoked", audit[0]);

      // She still meets the rule: neither her reopening, a new write nor the sweep records it again.
      assert.equal((await w.enrolment(e)).status, "active");
      await w.mark(s1, e, "late");
      await w.sweep();
      assert.equal((await w.completions(e)).length, 1);
      assert.equal((await w.enrolment(e)).status, "active");

      // Moved out of completed to another closed status without a reason or a stamp (raw SQL): the
      // record says so, names nobody, and says she was not reopened.
      const other = await w.enrol();
      await w.mark(s1, other);
      await c.query(`UPDATE programme_enrolments SET status = 'withdrawn', status_reason = '  ', updated_at = now() WHERE id = $1`, [other]);
      const [unstamped] = await w.completions(other);
      assert.deepEqual([unstamped.revoke_reason, unstamped.revoked_by_user_id], ["status changed from completed", null]);
      const [withdrawn] = await w.audits(other, "programme_enrolment.completion_revoked");
      assert.equal(withdrawn.user_id, null);
      assert.deepEqual(withdrawn.metadata, { completionId: unstamped.id, ruleId: rule, reopened: false });
      assertDocumented("programme_enrolment.completion_revoked", withdrawn);
    } finally {
      await w.cleanup();
    }
  });
});

test("turning a rule on completes, at that commit, everyone who already meets it", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-activate"));
    try {
      const s1 = await w.session();
      const rule = await w.rule({ pct: 100, items: [{ session: s1 }] });
      const meets = await w.enrol();
      await w.mark(s1, meets);
      const lacks = await w.enrol();
      await w.mark(s1, lacks, "absent");
      await c.query("BEGIN");
      await w.activate(rule);
      assert.deepEqual(await w.completions(meets), [], "not before the commit");
      await c.query("COMMIT");
      assert.deepEqual((await w.completions(meets)).map((r) => [r.rule_id, r.method]), [[rule, "auto"]]);
      assert.equal((await w.enrolment(meets)).status, "completed");
      assert.deepEqual(await w.completions(lacks), []);
    } finally {
      await w.cleanup();
    }
  });
});

test("a failure inside the evaluation never fails the writer's commit, and the sweep skips only the enrolment that failed", { skip }, async () => {
  await withClient(async (c) => {
    const w = await world(c, tag("cr-fail"));
    // A writer who may not run the completion functions (EXECUTE is revoked from PUBLIC):
    // its own write is all it can do.
    const role = `gml_${w.t.replace(/-/g, "_")}`;
    const t = await connect();
    try {
      const p1 = await w.phase();
      await w.rule({ pct: 0, cohort: w.c1, items: [{ phase: p1 }], active: true });
      const e = await w.enrol();
      await w.phaseAs(e, p1, "in_progress");
      await c.query(`CREATE ROLE ${role} NOLOGIN BYPASSRLS`);
      await c.query(`GRANT SELECT, UPDATE ON enrolment_phases TO ${role}`);
      await c.query(`GRANT SELECT ON completion_rules TO ${role}`);
      // Held meanwhile, so no other file's nightly sweep evaluates her either (SKIP LOCKED):
      // the writer's own evaluation is the only one that could have recorded her.
      await t.query("BEGIN");
      await t.query(`SELECT 1 FROM programme_enrolments WHERE id = $1 FOR SHARE`, [e]);
      const warnings = await warningsDuring(c, async () => {
        await c.query("BEGIN");
        await c.query(`SET LOCAL ROLE ${role}`);
        await c.query(`UPDATE enrolment_phases SET status = 'completed', completed_on = current_date WHERE enrolment_id = $1`, [e]);
        await c.query("COMMIT");
      });
      assert.deepEqual(warnings, [`[completion] enrolment ${e} not evaluated: permission denied for function apply_programme_completion`]);
      assert.equal((await c.query(`SELECT status FROM enrolment_phases WHERE enrolment_id = $1`, [e])).rows[0].status, "completed", "the save is kept");
      assert.deepEqual(await w.completions(e), []);
      await t.query("COMMIT");
      await w.sweep();
      assert.equal((await w.enrolment(e)).status, "completed", "the sweep completes her later");

      // An administrator records x's completion by hand at the very moment the rule is turned on:
      // x's evaluation waits on that record, times out and is skipped; y's still completes.
      const s1 = await w.session({ cohort: w.c2 });
      const rule = await w.rule({ pct: 100, cohort: w.c2, items: [{ session: s1 }] });
      const [x, y] = [await w.enrol({ cohort: w.c2 }), await w.enrol({ cohort: w.c2 })];
      await w.mark(s1, x);
      await w.mark(s1, y);
      await t.query("BEGIN");
      await t.query(
        `INSERT INTO enrolment_completions (enrolment_id, programme_id, rule_id, method, closed_enrolment, reason, recorded_by_user_id)
         VALUES ($1, $2, $3, 'admin', true, 'Recorded by hand', $4)`,
        [x, w.programme, rule, w.admin],
      );
      const timedOut = await warningsDuring(c, async () => {
        await c.query("BEGIN");
        await c.query(`SET LOCAL lock_timeout = '300ms'`);
        await w.activate(rule);
        await c.query("COMMIT");
      });
      assert.deepEqual(timedOut, [`[completion] enrolment ${x} not evaluated: canceling statement due to lock timeout`]);
      assert.equal((await w.enrolment(y)).status, "completed");
      assert.deepEqual(await w.completions(x), []);
      await t.query("ROLLBACK");
      await w.sweep(w.c2);
      assert.deepEqual((await w.completions(x)).map((r) => r.method), ["auto"]);
    } finally {
      await t.end().catch(() => undefined);
      await c.query(`DROP OWNED BY ${role}`).catch(() => undefined);
      await c.query(`DROP ROLE IF EXISTS ${role}`);
      await w.cleanup();
    }
  });
});
