// Programme progress (spec 172, R5: AS-09; BD-3 tracking only), against raw rows.
//
// One cohort built by hand: sessions in every state (held, scheduled in the
// past, scheduled to come, dateless, cancelled, and one in another cohort),
// marks of each status including marks that must never count (on a session
// still to come, on a cancelled one), a withdrawn enrolment, phase rows for
// some and not others, and consents of every state. The figures are asserted
// exactly, then reconciled with SQL counts that do not share the library's
// formulation (they never read a session's 'held' status, only its date).

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import "./_ui.js"; // the @/ alias and server-only stub
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { closeAppDb } from "./_server-actions.js";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const lib = () => import("../../apps/web/src/lib/programmes/progress.ts");
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;
const ASCEND = "00000000-0000-0000-0000-000000000102";
const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);

type World = {
  f: Fixture;
  cohort: string;
  other: string;
  enrol: Record<"a" | "b" | "c" | "e" | "w", string>;
  person: Record<"a" | "b" | "c" | "e" | "w", string>;
  phases: string[];
  sessions: Record<"held" | "past" | "markedHeld" | "future" | "dateless" | "cancelledPast" | "cancelledFuture" | "elsewhere", string>;
};

// completed/not_completed need an end date (programme_enrolments_open_check).
async function world(f: Fixture, t: string): Promise<World> {
  const person = {} as World["person"];
  const enrol = {} as World["enrol"];
  const cohort = await f.row("cohorts", { programme_id: ASCEND, code: t, label: `Cohort ${t}` });
  const other = await f.row("cohorts", { programme_id: ASCEND, code: `o${t}`.slice(0, 24), label: `Other ${t}` });
  const enrolIn = async (key: keyof World["enrol"], status: string) => {
    person[key] = await f.row("ascend_participants", { full_name: `${key.toUpperCase()} ${t}`, institution_kind: "na" });
    enrol[key] = await f.row("programme_enrolments", {
      programme_id: ASCEND,
      cohort_id: cohort,
      ascend_participant_id: person[key],
      status,
      ...(status === "active" || status === "paused" ? {} : { ended_on: "2026-01-01" }),
    });
  };
  await enrolIn("a", "active");
  await enrolIn("b", "paused");
  await enrolIn("c", "completed");
  await enrolIn("e", "active");
  await enrolIn("w", "withdrawn");

  const session = (key: string, n: number, values: Record<string, unknown>) =>
    f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: cohort, sequence: n, title: `${key} ${t}`, ...values });
  const sessions = {
    held: await session("held", 1, { status: "held", scheduled_at: at(-10) }),
    past: await session("past", 2, { status: "scheduled", scheduled_at: at(-5) }), // never flipped: it happened
    markedHeld: await session("markedHeld", 3, { status: "held", scheduled_at: at(-3) }),
    future: await session("future", 4, { status: "scheduled", scheduled_at: at(3) }),
    dateless: await session("dateless", 5, { status: "scheduled", scheduled_at: null }),
    cancelledPast: await session("cancelledPast", 6, { status: "scheduled", scheduled_at: at(-2) }), // cancelled below, after it was marked
    cancelledFuture: await session("cancelledFuture", 7, { status: "cancelled", scheduled_at: at(4), cancelled_at: new Date() }),
    elsewhere: await f.row("rtt_sessions", { programme_id: ASCEND, cohort_id: other, sequence: 1, title: `elsewhere ${t}`, status: "held", scheduled_at: at(-9) }),
  };

  const mark = (e: string, s: string, status: string, minutes: number | null = null) =>
    f.row("rtt_attendance", { rtt_session_id: s, enrolment_id: e, status, minutes_attended: minutes });
  // A: attended twice (one late), absent once; marks on a session to come and a cancelled one that never count.
  await mark(enrol.a, sessions.held, "present", 60);
  await mark(enrol.a, sessions.past, "late", 45);
  await mark(enrol.a, sessions.markedHeld, "absent");
  await mark(enrol.a, sessions.future, "present", 99);
  await mark(enrol.a, sessions.cancelledPast, "present", 77);
  // The database refuses a mark on a cancelled session, but a session cancelled after it was marked keeps its marks.
  await f.c.query(`UPDATE rtt_sessions SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [sessions.cancelledPast]);
  // B: excused once, attended once, the third session unmarked.
  await mark(enrol.b, sessions.held, "excused");
  await mark(enrol.b, sessions.past, "present", 30);
  // C: absent once, two unmarked.
  await mark(enrol.c, sessions.held, "absent");
  // W (withdrawn): attended two of three before leaving. E: no marks at all.
  await mark(enrol.w, sessions.held, "present", 60);
  await mark(enrol.w, sessions.past, "present", 60);

  const phases = (await f.c.query(`SELECT id FROM phases WHERE programme_id = $1 ORDER BY sequence`, [ASCEND])).rows.map((r) => r.id as string);
  assert.equal(phases.length, 3, "ASCEND has three phases");
  const phase = (e: string, p: number, status: string) =>
    f.row("enrolment_phases", { enrolment_id: e, programme_id: ASCEND, phase_id: phases[p], status, ...(status === "completed" ? { completed_on: "2026-02-01" } : {}) });
  await phase(enrol.a, 0, "completed");
  await phase(enrol.a, 1, "in_progress");
  await phase(enrol.b, 0, "exempt");
  await phase(enrol.w, 0, "completed");

  const file = (n: string) =>
    f.row("files", { bucket: "documents", object_key: `consent/${t}/${n}.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
  const consent = async (who: keyof World["person"], n: string, values: Record<string, unknown>) =>
    f.row("consent_documents", { participant_id: person[who], file_id: await file(n), ...values });
  const reviewed = { reviewed_at: new Date() };
  const old = await consent("a", "a-old", { programme_id: ASCEND, status: "superseded" });
  await consent("a", "a-now", { programme_id: ASCEND, status: "verified", supersedes_id: old, ...reviewed });
  await consent("b", "b-general", { programme_id: null, status: "received" }); // the general consent counts
  await consent("c", "c-rejected", { programme_id: ASCEND, status: "rejected", review_note: "Unsigned", ...reviewed });
  // E: a rejected form for ASCEND but a valid general one -- the valid one wins.
  await consent("e", "e-rejected", { programme_id: ASCEND, status: "rejected", ...reviewed });
  await consent("e", "e-general", { programme_id: null, status: "received" });
  await consent("w", "w-withdrawn", { programme_id: ASCEND, status: "withdrawn", withdrawn_at: new Date() }); // withdrawn is no consent

  return { f, cohort, other, enrol, person, phases, sessions };
}

async function withWorld(body: (w: World, t: string) => Promise<void>) {
  await withClient(async (c) => {
    const t = tag("pgr");
    const f = fixture(c, t);
    try {
      await body(await world(f, t), t);
    } finally {
      await f.cleanup();
    }
  });
}

/** Every figure of an enrolment, as the assertions below spell them. */
const figures = (p: { sessions: { held: number; scheduled: number; cancelled: number }; attended: number; absent: number; excused: number; unmarked: number; minutesAttended: number }) =>
  [p.sessions.held, p.sessions.scheduled, p.sessions.cancelled, p.attended, p.absent, p.excused, p.unmarked, p.minutesAttended];

test("a cohort's figures are exact: held includes a past scheduled session, cancelled is never held or missed, marks outside held sessions never count", { skip }, async () => {
  const { cohortProgress } = await lib();
  await withWorld(async (w) => {
    const p = await cohortProgress(appDb(), w.cohort);
    const by = (k: keyof World["enrol"]) => p.enrolments.find((e) => e.enrolmentId === w.enrol[k])!;
    // held 3 (held, past, markedHeld), to come 2 (future, dateless), cancelled 2; the other cohort's session is nobody's here.
    //            held to-come cancelled attended absent excused unmarked minutes
    assert.deepEqual(figures(by("a")), [3, 2, 2, 2, 1, 0, 0, 105]);
    assert.deepEqual(figures(by("b")), [3, 2, 2, 1, 0, 1, 1, 30]);
    assert.deepEqual(figures(by("c")), [3, 2, 2, 0, 1, 0, 2, 0]);
    assert.deepEqual(figures(by("e")), [3, 2, 2, 0, 0, 0, 3, 0]);
    assert.deepEqual(figures(by("w")), [3, 2, 2, 2, 0, 0, 1, 120], "a withdrawn enrolment keeps its own figures");

    assert.deepEqual(p.enrolments.map((e) => [e.status, e.counted]).sort(), [
      ["active", true],
      ["active", true],
      ["completed", true],
      ["paused", true],
      ["withdrawn", false],
    ]);
    const t = p.totals;
    assert.equal(t.enrolments, 4, "the withdrawn one is not in the denominator");
    assert.equal(t.withdrawn, 1);
    assert.deepEqual(t.sessions, { held: 3, scheduled: 2, cancelled: 2 });
    assert.equal(t.possible, 12, "3 held sessions x 4 counted enrolments");
    assert.deepEqual([t.attended, t.absent, t.excused, t.unmarked, t.minutesAttended], [3, 2, 1, 6, 135], "W's two attended sessions and 120 minutes are left out");
    assert.equal(t.attended + t.absent + t.excused + t.unmarked, t.possible, "every possible mark is accounted for");
  });
});

test("phases: every phase of the programme, 'not started' where there is no row; consent: the programme's or the general one, valid before rejected", { skip }, async () => {
  const { cohortProgress } = await lib();
  await withWorld(async (w) => {
    const p = await cohortProgress(appDb(), w.cohort);
    const by = (k: keyof World["enrol"]) => p.enrolments.find((e) => e.enrolmentId === w.enrol[k])!;
    const phases = (k: keyof World["enrol"]) => by(k).phases.map((x) => [x.phaseId, x.status, x.completedOn]);
    assert.deepEqual(phases("a"), [[w.phases[0], "completed", "2026-02-01"], [w.phases[1], "in_progress", null], [w.phases[2], "not_started", null]]);
    assert.deepEqual(phases("b"), [[w.phases[0], "exempt", null], [w.phases[1], "not_started", null], [w.phases[2], "not_started", null]]);
    assert.deepEqual(phases("e").map((x) => x[1]), ["not_started", "not_started", "not_started"], "no rows at all");
    assert.deepEqual(by("a").phases.map((x) => x.sequence), [1, 2, 3], "in the programme's order");

    const state = (k: keyof World["enrol"]) => by(k).consent.state;
    assert.equal(state("a"), "verified", "the superseded older form is not the current one");
    assert.equal(state("b"), "received", "the general consent");
    assert.equal(state("c"), "rejected");
    assert.equal(by("c").consent.reviewNote, "Unsigned");
    assert.equal(state("e"), "received", "a valid general consent beats a rejected ASCEND one");
    assert.equal(state("w"), "none", "a withdrawn consent is none");
    const file = (await w.f.c.query(`SELECT file_id FROM consent_documents WHERE participant_id = $1 AND status = 'verified'`, [w.person.a])).rows[0].file_id;
    assert.equal(by("a").consent.fileId, file);

    // Totals count only the four enrolments in the denominator.
    assert.deepEqual(p.totals.consent, { none: 0, received: 2, verified: 1, rejected: 1 }, "W (none) is not counted");
    assert.deepEqual(
      p.totals.phases.map((x) => [x.sequence, x.completed, x.in_progress, x.exempt, x.not_started]),
      [[1, 1, 0, 1, 2], [2, 0, 1, 0, 3], [3, 0, 0, 0, 4]],
      "W's completed Phase 1 is not in the totals",
    );
  });
});

test("the totals reconcile with SQL counts that read dates, not the session's held status", { skip }, async () => {
  const { cohortProgress } = await lib();
  await withWorld(async (w) => {
    const p = await cohortProgress(appDb(), w.cohort);
    const raw = (
      await w.f.c.query(
        `SELECT
           count(*) FILTER (WHERE a.status IN ('present', 'late'))::int AS attended,
           count(*) FILTER (WHERE a.status = 'absent')::int AS absent,
           count(*) FILTER (WHERE a.status = 'excused')::int AS excused,
           coalesce(sum(a.minutes_attended) FILTER (WHERE a.status IN ('present', 'late')), 0)::int AS minutes
         FROM rtt_attendance a
         JOIN programme_enrolments e ON e.id = a.enrolment_id
         JOIN rtt_sessions s ON s.id = a.rtt_session_id AND s.cohort_id = e.cohort_id
         WHERE e.cohort_id = $1 AND e.status <> 'withdrawn' AND s.status <> 'cancelled' AND s.scheduled_at < now()`,
        [w.cohort],
      )
    ).rows[0];
    assert.deepEqual([p.totals.attended, p.totals.absent, p.totals.excused, p.totals.minutesAttended], [raw.attended, raw.absent, raw.excused, raw.minutes]);

    const sessions = (
      await w.f.c.query(
        `SELECT count(*) FILTER (WHERE status <> 'cancelled' AND scheduled_at < now())::int AS held,
                count(*) FILTER (WHERE status <> 'cancelled' AND (scheduled_at IS NULL OR scheduled_at >= now()))::int AS scheduled,
                count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
         FROM rtt_sessions WHERE cohort_id = $1`,
        [w.cohort],
      )
    ).rows[0];
    assert.deepEqual(p.totals.sessions, sessions);
    const counted = (await w.f.c.query(`SELECT count(*)::int AS n FROM programme_enrolments WHERE cohort_id = $1 AND status <> 'withdrawn'`, [w.cohort])).rows[0].n;
    assert.equal(p.totals.enrolments, counted);
    assert.equal(p.totals.unmarked, sessions.held * counted - raw.attended - raw.absent - raw.excused);
  });
});

test("'held' follows the date: a later clock turns a scheduled session into a held one, a cancelled one never", { skip }, async () => {
  const { cohortProgress, enrolmentProgress } = await lib();
  await withWorld(async (w) => {
    const later = new Date(Date.now() + 30 * DAY);
    const a = (await enrolmentProgress(appDb(), w.enrol.a, later))!;
    // The session at +3 days is now held, so A's mark of 99 minutes on it counts; the dateless one still is not, nor the cancelled ones.
    assert.deepEqual(figures(a), [4, 1, 2, 3, 1, 0, 0, 204]);
    const p = await cohortProgress(appDb(), w.cohort, later);
    assert.equal(p.totals.possible, 16);
    assert.equal(p.totals.unmarked, 16 - p.totals.attended - p.totals.absent - p.totals.excused);
  });
});

test("one enrolment, one participant's list, and the cohort give the same rows, in a constant number of queries", { skip }, async () => {
  const { cohortProgress, enrolmentProgress, participantProgress } = await lib();
  await withWorld(async (w) => {
    let queries = 0;
    const db = appDb();
    const counting = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "execute") return (...args: unknown[]) => (queries++, (target.execute as (...a: unknown[]) => unknown)(...args));
        return Reflect.get(target, prop, receiver);
      },
    });
    const now = new Date();
    const cohort = await cohortProgress(counting, w.cohort, now);
    assert.ok(queries <= 5, `${queries} queries for ${cohort.enrolments.length} enrolments`);
    const one = await enrolmentProgress(counting, w.enrol.b, now);
    assert.deepEqual(one, cohort.enrolments.find((e) => e.enrolmentId === w.enrol.b));
    assert.deepEqual(await participantProgress(counting, w.person.c, now), [cohort.enrolments.find((e) => e.enrolmentId === w.enrol.c)]);
    assert.equal(await enrolmentProgress(counting, "00000000-0000-0000-0000-00000000dead", now), null);
    assert.deepEqual((await cohortProgress(counting, w.other, now)).totals.enrolments, 0, "an empty cohort");
    assert.deepEqual((await cohortProgress(counting, w.other, now)).totals.sessions, { held: 1, scheduled: 0, cancelled: 0 }, "with its own session counted");
  });
});

test("consentFor needs no enrolment: none, then the programme's own, rejected last", { skip }, async () => {
  const { consentFor } = await lib();
  await withClient(async (c) => {
    const t = tag("pgc");
    const f = fixture(c, t);
    try {
      const person = await f.row("ascend_participants", { full_name: `Solo ${t}`, institution_kind: "na" });
      assert.deepEqual(await consentFor(appDb(), person, ASCEND), { state: "none", fileId: null, reviewNote: null, consentId: null, source: null });
      const file = await f.row("files", { bucket: "documents", object_key: `consent/${t}/1.pdf`, mime_type: "application/pdf", kind: "attachment", status: "stored" });
      const consent = await f.row("consent_documents", { participant_id: person, programme_id: ASCEND, file_id: file });
      assert.deepEqual(await consentFor(appDb(), person, ASCEND), { state: "received", fileId: file, reviewNote: null, consentId: consent, source: "upload" });
    } finally {
      await f.cleanup();
    }
  });
});
