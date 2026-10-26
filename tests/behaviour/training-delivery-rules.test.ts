// Training delivery: the database rules (spec 172, RT-12/RT-13; ADR-05/06/12/13, BD-4).
//
// Raw SQL on purpose: the admin grid's create and the CSV import validate
// outside their transaction, so _post/019's triggers and the composite FKs are
// the only guarantee that every writer keeps staffing, certification,
// attendance and observations consistent.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { needsDatabase, withClient, tag, DATABASE_URL } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";

const skip = needsDatabase();
const RTT = "00000000-0000-0000-0000-000000000101";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const DAY = 86_400_000;
/** The IST date n days from now, as the triggers compute it. */
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + n * DAY));
const at = (n: number) => new Date(Date.now() + n * DAY).toISOString();
type PgError = { code?: string; constraint?: string };
const violates = (constraint: string) => (e: PgError) => e.constraint === constraint;

async function world(f: Fixture, t: string) {
  const c = f.c;
  const district = await f.row("districts", { name: `D ${t}`, code: t.slice(-12) });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const school = await f.row("schools", { zone_id: zone, name: `S ${t}`, code: `s${t.slice(-11)}` });
  const teacherOf = async (name: string) => {
    const user = await f.user("teacher", name);
    return { user, teacher: await f.row("teachers", { school_id: school, full_name: `${name} ${t}`, user_id: user }) };
  };
  const programme = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `Tracking ${t}`, workflow: "tracking" });
  const cohort = await f.row("cohorts", { programme_id: programme, code: "C1", label: `C1 ${t}` });
  const otherCohort = await f.row("cohorts", { programme_id: programme, code: "C2", label: `C2 ${t}` });
  let seq = 0;
  const session = (n: number, cohortId = cohort) =>
    f.row("rtt_sessions", { programme_id: programme, cohort_id: cohortId, sequence: ++seq, title: `S${seq} ${t}`, scheduled_at: at(n) });
  const staff = (userId: string, role: string, extra: Record<string, unknown> = {}) =>
    f.row("programme_staff", { user_id: userId, programme_id: programme, staff_role: role, ...extra });
  const duty = (sessionId: string, staffId: string, userId: string, responsibility: string) =>
    f.row("session_staff", { rtt_session_id: sessionId, programme_staff_id: staffId, user_id: userId, responsibility });
  const certify = (p: { user: string; teacher: string }, extra: Record<string, unknown> = {}) =>
    f.row("certifications", { user_id: p.user, teacher_id: p.teacher, kind: "indigenous_trainer", certified_on: day(-400), ...extra });
  const liveDuties = async (staffId: string) =>
    (await c.query("SELECT rtt_session_id FROM session_staff WHERE programme_staff_id = $1 AND removed_at IS NULL", [staffId])).rows.map(
      (r) => r.rtt_session_id as string,
    );
  return { c, school, teacherOf, programme, cohort, otherCohort, session, staff, duty, certify, liveDuties };
}

test("BD-4: an indigenous trainer needs her own live certification, on the start date and on every session date", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("bd4");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const other = await w.teacherOf("Other");

      await assert.rejects(w.staff(dolkar.user, "indigenous_trainer"), violates("programme_staff_certified"), "no certification");
      const othersCert = await w.certify(other);
      await assert.rejects(
        w.staff(dolkar.user, "indigenous_trainer", { certification_id: othersCert }),
        (e: PgError) => e.code === "23503" && e.constraint === "programme_staff_certification_fk",
        "someone else's certification",
      );
      await assert.rejects(
        f.row("certifications", { user_id: other.user, teacher_id: dolkar.teacher, kind: "indigenous_trainer", certified_on: day(-1) }),
        violates("certification_teacher_matches"),
        "certified as another person's teacher record",
      );

      const notYet = await w.certify(dolkar, { certified_on: day(10) });
      await assert.rejects(w.staff(dolkar.user, "indigenous_trainer", { certification_id: notYet }), violates("programme_staff_certified"), "awarded after the start date");
      await c.query("UPDATE certifications SET revoked_at = now(), revoke_reason = 'test' WHERE id = $1", [notYet]);
      await assert.rejects(
        w.staff(dolkar.user, "indigenous_trainer", { certification_id: notYet, valid_from: day(20) }),
        violates("programme_staff_certified"),
        "revoked",
      );

      const cert = await w.certify(dolkar, { valid_until: day(30) });
      const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert });
      await w.duty(await w.session(5), role, dolkar.user, "trainer");
      await assert.rejects(w.duty(await w.session(60), role, dolkar.user, "trainer"), violates("session_staff_consistent"), "certification expired by the session date");
    } finally {
      await f.cleanup();
    }
  });
});

test("a session duty fits the programme, cohort, dates, role and an active login", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("duty");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const person = (name: string) => f.user("member", name);
      const trainer = await person("trainer");
      const assistant = await person("assistant");
      const trainerRole = await w.staff(trainer, "trainer", { cohort_id: w.cohort });
      const assistantRole = await w.staff(assistant, "assistant_trainer");
      const s = await w.session(5);
      const refused = (p: Promise<unknown>, why: string) => assert.rejects(p, violates("session_staff_consistent"), why);

      await refused(w.duty(s, assistantRole, assistant, "trainer"), "an assistant cannot take the trainer duty");
      await w.duty(s, assistantRole, assistant, "assistant_trainer");
      await w.duty(await w.session(6), assistantRole, assistant, "support");
      await refused(w.duty(await w.session(5, w.otherCohort), trainerRole, trainer, "trainer"), "a role for another cohort");
      const rttRole = await f.row("programme_staff", { user_id: trainer, programme_id: RTT, staff_role: "trainer" });
      await refused(w.duty(await w.session(7), rttRole, trainer, "trainer"), "a role in another programme");
      await assert.rejects(w.duty(await w.session(9), trainerRole, assistant, "trainer"), (e: PgError) => e.code === "23503", "a duty under someone else's role");

      const later = await person("later");
      await refused(w.duty(s, await w.staff(later, "trainer", { valid_from: day(10) }), later, "trainer"), "the role starts after the session");
      const gone = await person("gone");
      const goneRole = await w.staff(gone, "trainer");
      await c.query("UPDATE users SET active = false WHERE id = $1", [gone]);
      await refused(w.duty(s, goneRole, gone, "trainer"), "an inactive login");
      const cancelled = await w.session(8);
      await c.query("UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [cancelled]);
      await refused(w.duty(cancelled, trainerRole, trainer, "trainer"), "a cancelled session");

      // Edits that would invalidate a live duty are refused, on either side.
      await w.duty(s, trainerRole, trainer, "trainer");
      await refused(c.query("UPDATE rtt_sessions SET cohort_id = $2 WHERE id = $1", [s, w.otherCohort]), "session moved to another cohort");
      await refused(c.query("UPDATE rtt_sessions SET scheduled_at = $2 WHERE id = $1", [s, at(-30)]), "session moved before the role starts");
      await refused(c.query("UPDATE programme_staff SET valid_from = $2 WHERE id = $1", [trainerRole, day(7)]), "role now starts after the session");
      await refused(c.query("UPDATE programme_staff SET staff_role = 'training_observer' WHERE id = $1", [trainerRole]), "role no longer fits the duty");
      await c.query("UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [s]);
      assert.deepEqual(await w.liveDuties(trainerRole), [s], "a cancelled session keeps its duties as history");
    } finally {
      await f.cleanup();
    }
  });
});

test("revoking or ending a role or a certification ends the duties that rest on it, not the past ones", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("cascade");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const [past, soon, later] = [await w.session(-3), await w.session(5), await w.session(20)];
      const staffOn = async (cert: string, sessions: string[]) => {
        const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert, valid_from: day(-30) });
        for (const s of sessions) await w.duty(s, role, dolkar.user, "trainer");
        return role;
      };

      const cert = await w.certify(dolkar);
      const role = await staffOn(cert, [past, soon, later]);
      await c.query("UPDATE certifications SET revoked_at = now(), revoke_reason = 'test' WHERE id = $1", [cert]);
      const revoked = (await c.query("SELECT revoked_at, revoke_reason FROM programme_staff WHERE id = $1", [role])).rows[0];
      assert.equal(revoked.revoke_reason, "certification revoked");
      assert.deepEqual(await w.liveDuties(role), [past], "future duties removed, the past one kept");

      const cert2 = await w.certify(dolkar);
      const role2 = await staffOn(cert2, [soon, later]); // the past duty is still hers, as history
      const startsLater = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert2, cohort_id: w.otherCohort, valid_from: day(15) });
      await c.query("UPDATE certifications SET valid_until = $2 WHERE id = $1", [cert2, day(10)]);
      const ended = (await c.query("SELECT to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM programme_staff WHERE id = $1", [role2])).rows[0];
      assert.equal(ended.valid_to, day(10), "the role ends with the certification");
      assert.deepEqual(await w.liveDuties(role2), [soon], "the duty after the new end is removed");
      assert.equal(
        (await c.query("SELECT revoke_reason FROM programme_staff WHERE id = $1", [startsLater])).rows[0].revoke_reason,
        "certification expired",
        "a role that would start after the certification ends is revoked",
      );
      await assert.rejects(
        c.query("UPDATE certifications SET certified_on = $2 WHERE id = $1", [cert2, day(-5)]),
        violates("programme_staff_certified"),
        "the award date cannot move after a role that rests on it",
      );

      const trainer = await f.user("member", "trainer");
      const plain = await w.staff(trainer, "trainer", { valid_from: day(-30) });
      for (const s of [past, soon]) await w.duty(s, plain, trainer, "trainer");
      await c.query("UPDATE programme_staff SET revoked_at = now(), revoke_reason = 'left' WHERE id = $1", [plain]);
      assert.deepEqual(await w.liveDuties(plain), [past]);
    } finally {
      await f.cleanup();
    }
  });
});

test("attendance keys: RTT marks by teacher (upsert unchanged), others by an enrolment of the session's cohort", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("att");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const { teacher } = await w.teacherOf("Tsering");
      const phase = await f.row("phases", { label: `R${t.slice(-22)}`, sequence: 10_000 + Math.floor(Math.random() * 1_000_000) });
      const term = await f.row("terms", { phase_id: phase, name: `T ${t}`, sequence: 1 });
      const subject = await f.row("rtt_subjects", { term_id: term, name: `S ${t}` });
      const rttSession = await f.row("rtt_sessions", { rtt_subject_id: subject, sequence: 1, title: `RTT ${t}` });

      const upsert = `INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status) VALUES ($1, $2, $3)
                      ON CONFLICT (rtt_session_id, teacher_id) DO UPDATE SET status = EXCLUDED.status RETURNING id`;
      const { rows } = await c.query(upsert, [rttSession, teacher, "present"]);
      f.defer("DELETE FROM rtt_attendance WHERE id = $1", [rows[0].id]);
      await c.query(upsert, [rttSession, teacher, "late"]);
      assert.equal((await c.query("SELECT status FROM rtt_attendance WHERE id = $1", [rows[0].id])).rows[0].status, "late");

      // Her automatic RTT-ALL enrolment (_post/024).
      const rttEnrolment = (await c.query("SELECT id FROM programme_enrolments WHERE teacher_id = $1 AND cohort_id = $2", [teacher, RTT_ALL])).rows[0].id as string;
      const mark = (session: string, key: Record<string, string>) => f.row("rtt_attendance", { rtt_session_id: session, status: "present", ...key });
      await assert.rejects(mark(rttSession, { enrolment_id: rttEnrolment }), violates("rtt_attendance_consistent"), "an RTT mark by enrolment");

      const s = await w.session(-1);
      const enrolled = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: teacher });
      const elsewhere = await w.teacherOf("Elsewhere");
      const otherEnrolment = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.otherCohort, teacher_id: elsewhere.teacher });
      await assert.rejects(mark(s, { teacher_id: teacher }), violates("rtt_attendance_consistent"), "a non-RTT mark by teacher");
      await assert.rejects(mark(s, { enrolment_id: otherEnrolment }), violates("rtt_attendance_consistent"), "an enrolment of another cohort");
      await assert.rejects(mark(s, { teacher_id: teacher, enrolment_id: enrolled }), (e: PgError) => e.code === "23514", "both keys");
      await mark(s, { enrolment_id: enrolled });
      await assert.rejects(mark(s, { enrolment_id: enrolled }), (e: PgError) => e.code === "23505", "one mark per enrolment");

      const cancelled = await w.session(-2);
      await c.query("UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [cancelled]);
      await assert.rejects(mark(cancelled, { enrolment_id: enrolled }), violates("rtt_attendance_consistent"), "a cancelled session");
      await assert.rejects(
        f.row("rtt_sessions", { programme_id: w.programme, sequence: 99, title: `no cohort ${t}` }),
        violates("rtt_sessions_programme_shape"),
        "a non-RTT session belongs to a cohort",
      );
      await assert.rejects(f.row("rtt_sessions", { sequence: 99, title: `no subject ${t}` }), violates("rtt_sessions_programme_shape"), "an RTT session has a subject");
    } finally {
      await f.cleanup();
    }
  });
});

// DB-1: the key rule judged a mark only when the mark was written, so moving the
// session or the enrolment under it left marks that progress.ts drops.
const keeps = (words: RegExp) => (e: PgError & { message?: string }) =>
  e.code === "23514" && e.constraint === "rtt_attendance_consistent" && words.test(e.message ?? "");
const SESSION_KEEPS = /marks on the session that no longer fit/;
const ENROLMENT_KEEPS = /marks of the enrolment on sessions/;

test("DB-1: a session or an enrolment holding attendance marks cannot move out from under them", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("att-move");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const { teacher } = await w.teacherOf("Tsering");
      const enrolled = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: teacher });
      const s = await w.session(-1);
      const mark = await f.row("rtt_attendance", { rtt_session_id: s, enrolment_id: enrolled, status: "present" });
      const cohortOf = async (table: string, id: string) => (await c.query(`SELECT cohort_id FROM ${table} WHERE id = $1`, [id])).rows[0].cohort_id as string;

      await assert.rejects(c.query("UPDATE rtt_sessions SET cohort_id = $2 WHERE id = $1", [s, w.otherCohort]), keeps(SESSION_KEEPS), "the session's cohort");
      await assert.rejects(c.query("UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1", [enrolled, w.otherCohort]), keeps(ENROLMENT_KEEPS), "the enrolment's cohort");
      assert.equal(await cohortOf("rtt_sessions", s), w.cohort, "the refused move changed nothing");
      assert.equal(await cohortOf("programme_enrolments", enrolled), w.cohort);

      // Other changes to either row are not the rule's business.
      await c.query("UPDATE rtt_sessions SET title = 'renamed', scheduled_at = $2, status = 'held', cohort_id = cohort_id WHERE id = $1", [s, at(-2)]);
      await c.query("UPDATE programme_enrolments SET status = 'paused', cohort_id = cohort_id, programme_id = programme_id WHERE id = $1", [enrolled]);
      await c.query("UPDATE programme_enrolments SET status = 'active' WHERE id = $1", [enrolled]);

      // Without marks both move freely, and with the marks gone so does the session.
      const quiet = await w.session(-3);
      await c.query("UPDATE rtt_sessions SET cohort_id = $2 WHERE id = $1", [quiet, w.otherCohort]);
      const idle = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: (await w.teacherOf("Idle")).teacher });
      await c.query("UPDATE programme_enrolments SET cohort_id = $2 WHERE id = $1", [idle, w.otherCohort]);
      await c.query("DELETE FROM rtt_attendance WHERE id = $1", [mark]);
      await c.query("UPDATE rtt_sessions SET cohort_id = $2 WHERE id = $1", [s, w.otherCohort]);
      assert.equal(await cohortOf("rtt_sessions", s), w.otherCohort);
    } finally {
      await f.cleanup();
    }
  });
});

test("DB-1: a session cannot change programme while its marks are keyed for the old one", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("att-programme");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const { teacher } = await w.teacherOf("Dolma");
      const phase = await f.row("phases", { label: `R${t.slice(-22)}`, sequence: 10_000 + Math.floor(Math.random() * 1_000_000) });
      const term = await f.row("terms", { phase_id: phase, name: `T ${t}`, sequence: 1 });
      const subject = await f.row("rtt_subjects", { term_id: term, name: `S ${t}` });

      // An RTT session with a teacher's mark cannot become a tracking session ...
      const rtt = await f.row("rtt_sessions", { rtt_subject_id: subject, sequence: 1, title: `RTT ${t}` });
      f.defer("DELETE FROM rtt_attendance WHERE rtt_session_id = $1", [rtt]);
      await c.query("INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status) VALUES ($1, $2, 'present')", [rtt, teacher]);
      await assert.rejects(
        c.query("UPDATE rtt_sessions SET programme_id = $2, cohort_id = $3, rtt_subject_id = NULL WHERE id = $1", [rtt, w.programme, w.cohort]),
        keeps(SESSION_KEEPS),
        "teacher-keyed marks on a non-RTT session",
      );

      // ... and a tracking session with an enrolment's mark cannot become an RTT one.
      const enrolled = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: teacher });
      const s = await w.session(-1);
      await f.row("rtt_attendance", { rtt_session_id: s, enrolment_id: enrolled, status: "present" });
      await assert.rejects(
        c.query("UPDATE rtt_sessions SET programme_id = $2, cohort_id = NULL, rtt_subject_id = $3 WHERE id = $1", [s, RTT, subject]),
        keeps(SESSION_KEEPS),
        "enrolment-keyed marks on an RTT session",
      );
    } finally {
      await f.cleanup();
    }
  });
});

test("DB-1: a move and a mark that race wait for each other, in either order (session and enrolment)", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("att-race");
    const f = fixture(c, t);
    const a = new Client({ connectionString: DATABASE_URL });
    const b = new Client({ connectionString: DATABASE_URL });
    await a.connect();
    await b.connect();
    try {
      const w = await world(f, t);
      const { teacher } = await w.teacherOf("Stanzin");
      const enrolled = await f.row("programme_enrolments", { programme_id: w.programme, cohort_id: w.cohort, teacher_id: teacher });
      const s = await w.session(-1);
      f.defer("DELETE FROM rtt_attendance WHERE rtt_session_id = $1", [s]);
      const mark = "INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status) VALUES ($1, $2, 'present')";
      /** `waiter` has started waiting on `holder`'s open transaction. */
      const waitsOn = async (holder: Client) => {
        const pid = (await holder.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
        const until = Date.now() + 5_000;
        while (Date.now() < until) {
          if ((await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [pid])).rows[0].n > 0) return true;
          await new Promise((done) => setTimeout(done, 50));
        }
        return false;
      };
      const settle = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as PgError);

      for (const [what, move, id, words] of [
        ["session", "UPDATE rtt_sessions SET cohort_id = $1 WHERE id = $2", s, SESSION_KEEPS],
        ["enrolment", "UPDATE programme_enrolments SET cohort_id = $1 WHERE id = $2", enrolled, ENROLMENT_KEEPS],
      ] as const) {
        // The mark is being written: the move waits for it, then finds it and is refused.
        await c.query("DELETE FROM rtt_attendance WHERE rtt_session_id = $1", [s]);
        await a.query("BEGIN");
        await a.query(mark, [s, enrolled]);
        const moving = settle(b.query(move, [w.otherCohort, id]));
        const movedWaited = await waitsOn(a);
        await a.query("COMMIT");
        const refusedMove = await moving;
        assert.ok(movedWaited, `the ${what} move did not wait for the mark being written`);
        assert.ok(refusedMove && keeps(words)(refusedMove), `the ${what} move was not refused after the mark committed: ${String(refusedMove)}`);

        // The move is being made: the mark waits for it, then sees the new cohort and is refused.
        await c.query("DELETE FROM rtt_attendance WHERE rtt_session_id = $1", [s]);
        await a.query("BEGIN");
        await a.query(move, [w.otherCohort, id]);
        const marking = settle(b.query(mark, [s, enrolled]));
        const markWaited = await waitsOn(a);
        await a.query("COMMIT");
        const refusedMark = await marking;
        assert.ok(markWaited, `a mark did not wait for the ${what} move`);
        assert.ok(refusedMark && keeps(/enrolment in the session/)(refusedMark), `the mark was not refused after the ${what} move committed: ${String(refusedMark)}`);
        await c.query(move, [w.cohort, id]);
      }
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await a.end();
      await b.end();
      await f.cleanup();
    }
  });
});

test("a training observation is by the staffed observer, of a trainer or assistant, and frozen once submitted", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("obs");
    const f = fixture(c, t);
    try {
      const w = await world(f, t);
      const s = await w.session(1);
      let people = 0;
      const on = async (session: string, role: string, responsibility: string, extra: Record<string, unknown> = {}) => {
        const user = await f.user("member", `${responsibility}${++people}`);
        return w.duty(session, await w.staff(user, role, extra), user, responsibility);
      };
      const trainer = await on(s, "trainer", "trainer");
      const observer = await on(s, "training_observer", "training_observer");
      const volunteer = await on(s, "support", "support", { engagement: "volunteer" });
      const observe = (by: string, of: string, session = s) =>
        f.row("training_observations", { rtt_session_id: session, observer_session_staff_id: by, observed_session_staff_id: of });

      await assert.rejects(observe(trainer, observer), violates("training_observation_consistent"), "a trainer is not the observer");
      await assert.rejects(observe(observer, volunteer), violates("training_observation_consistent"), "a support duty is not observed");
      const elsewhere = await on(await w.session(2), "training_observer", "training_observer");
      await assert.rejects(observe(elsewhere, trainer), (e: PgError) => e.code === "23503", "an observer staffed on another session");

      const obs = await observe(observer, trainer);
      await c.query("UPDATE training_observations SET delivery_feedback = 'clear', status = 'submitted', submitted_at = now() WHERE id = $1", [obs]);
      await assert.rejects(
        c.query("UPDATE training_observations SET delivery_feedback = 'changed' WHERE id = $1", [obs]),
        violates("training_observation_consistent"),
        "submitted is final",
      );
    } finally {
      await f.cleanup();
    }
  });
});

test("DB-5: saving a duty without changing what the rule judges takes no lock on its role, so it cannot invert with a revoke", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("bd5-save");
    const f = fixture(c, t);
    const holder = new Client({ connectionString: DATABASE_URL });
    const saver = new Client({ connectionString: DATABASE_URL });
    await holder.connect();
    await saver.connect();
    try {
      const w = await world(f, t);
      const { user } = await w.teacherOf("Karma");
      const role = await w.staff(user, "trainer");
      const s = await w.session(5);
      const duty = await w.duty(s, role, user, "trainer");
      const save = (sql: string) => saver.query(sql, [duty]).then(() => "saved", (e: PgError) => e);
      const within = (p: Promise<unknown>, ms: number) => Promise.race([p, new Promise((done) => setTimeout(() => done("waiting"), ms))]);

      // A revoke (or the role's own edit) holds the role. A save of the duty that changes only when it was assigned
      // does not need the role, so it does not wait for it; before, it did, holding the duty's row while it waited.
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM programme_staff WHERE id = $1 FOR UPDATE", [role]);
      assert.equal(await within(save("UPDATE session_staff SET assigned_at = assigned_at + interval '1 minute' WHERE id = $1"), 2_000), "saved");

      // A change the rule judges still takes the role's lock, and is still judged.
      const judged = save("UPDATE session_staff SET responsibility = 'assistant_trainer' WHERE id = $1");
      assert.equal(await within(judged, 700), "waiting", "a change of duty waits for the role");
      await holder.query("ROLLBACK");
      assert.ok(violates("session_staff_consistent")((await judged) as PgError), "and is refused: an assistant duty does not fit a trainer's role");
      assert.deepEqual(await w.liveDuties(role), [s]);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await holder.end();
      await saver.end();
      await f.cleanup();
    }
  });
});

test("revoking a certification while someone staffs her: no duty survives, in either order", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("bd4-race");
    const f = fixture(c, t);
    const a = new Client({ connectionString: DATABASE_URL });
    const b = new Client({ connectionString: DATABASE_URL });
    await a.connect();
    await b.connect();
    try {
      const w = await world(f, t);
      const dolkar = await w.teacherOf("Dolkar");
      const insertDuty = (client: Client, session: string, role: string) =>
        client.query("INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility) VALUES ($1, $2, $3, 'trainer')", [
          session,
          role,
          dolkar.user,
        ]);
      const revoke = (client: Client, cert: string) =>
        client.query("UPDATE certifications SET revoked_at = now(), revoke_reason = 'race' WHERE id = $1", [cert]);

      // Revoke first: the staffing waits on the certification, then is refused.
      const cert = await w.certify(dolkar);
      const role = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert });
      f.defer("DELETE FROM session_staff WHERE programme_staff_id = $1", [role]);
      const s = await w.session(5);
      await a.query("BEGIN");
      await b.query("BEGIN");
      await revoke(a, cert);
      const staffing = insertDuty(b, s, role);
      await a.query("COMMIT");
      await assert.rejects(staffing, violates("session_staff_consistent"));
      await b.query("ROLLBACK");

      // Staffing first: the revoke waits for it, then removes the new duty.
      const cert2 = await w.certify(dolkar);
      const role2 = await w.staff(dolkar.user, "indigenous_trainer", { certification_id: cert2 });
      f.defer("DELETE FROM session_staff WHERE programme_staff_id = $1", [role2]);
      await b.query("BEGIN");
      await insertDuty(b, s, role2);
      await a.query("BEGIN");
      const revoking = revoke(a, cert2);
      await b.query("COMMIT");
      await revoking;
      await a.query("COMMIT");
      assert.deepEqual(await w.liveDuties(role2), []);
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await b.query("ROLLBACK").catch(() => undefined);
      await a.end();
      await b.end();
      await f.cleanup();
    }
  });
});
