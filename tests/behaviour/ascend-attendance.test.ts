// Attendance at an ASCEND session (Cycle 1, plan 13.2 and test 22): a mark that
// is already saved is changed only with a reason, each change keeps its own in
// the audit row with the old and the new value, and the data table neither
// changes nor deletes an ASCEND mark. Sessions of other programmes and RTT stay
// as they were. Real marking page, server action and database; invented people.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Client } from "pg";
import { signIn, outcome, form, closeAppDb, type TestUser } from "./_server-actions.js";
import { render, withAppRouter, openingTags, attr, decodeEntities } from "./_ui.js";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture } from "./_admin-fixture.js";
import { appDb } from "./_review-world.js";
import { markCohortAttendance } from "../../apps/web/src/lib/training/attendance.ts";
import { rttAttendanceEntity } from "../../apps/web/src/admin/entities/rtt-attendance.ts";
import type { AdminDb } from "../../apps/web/src/admin/types.ts";
import type { Db } from "../../apps/web/src/lib/visibility.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const ASCEND = "00000000-0000-0000-0000-000000000102";
const ON_SHEET = "guard.ascendAttendanceOnSheet";
const sessionPage = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/page.tsx");
const actions = () => import("../../apps/web/src/app/(authenticated)/attendance/[rttSessionId]/actions.ts");
const grid = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");

async function attendanceWorld(c: Client, label: string) {
  const t = tag(label);
  const f = fixture(c, t);
  const admin: TestUser = { id: await f.user("programme_admin", "pa"), role: "programme_admin" };
  const other = await f.row("programmes", { code: `T${t.slice(-22)}`, name: `OTHER ${t}`, workflow: "tracking" });
  const cohortOf = (programme: string, code: string) => f.row("cohorts", { programme_id: programme, code: `${code}${t.slice(-20)}`, label: `${code} ${t}` });
  const [ascendCohort, otherCohort] = [await cohortOf(ASCEND, "A"), await cohortOf(other, "B")];
  let seq = 0;
  const session = async (programme: string, cohort: string, over: Record<string, unknown> = {}) => {
    const id = await f.row("rtt_sessions", {
      programme_id: programme, cohort_id: cohort, sequence: ++seq, title: `S${seq} ${t}`, type: "in_person",
      scheduled_at: new Date(Date.now() - 86_400_000), ...over,
    });
    f.defer(`DELETE FROM rtt_attendance WHERE rtt_session_id = $1`, [id]);
    return id;
  };
  const enrol = async (programme: string, cohort: string, name: string) => {
    const person = await f.row("ascend_participants", { full_name: `${name} ${t}`, institution_kind: "institution", institution_name: `DIET ${t}` });
    return f.row("programme_enrolments", { programme_id: programme, cohort_id: cohort, ascend_participant_id: person });
  };
  /** A save of the sheet as the administrator posts it: marks, the reasons typed, and webinar minutes, by enrolment. */
  const save = async (sessionId: string, marks: Record<string, string>, reasons: Record<string, string> = {}, more: Record<string, string> = {}) => {
    signIn(admin);
    const { saveAttendanceAction } = await actions();
    const fields: Record<string, string> = { rttSessionId: sessionId, intent: "save", ...more };
    for (const [k, v] of Object.entries(marks)) fields[`status:${k}`] = v;
    for (const [k, v] of Object.entries(reasons)) fields[`reason:${k}`] = v;
    return outcome(() => saveAttendanceAction(undefined, form(fields)));
  };
  const saved = (sessionId: string, n: number) => ({ kind: "redirect" as const, location: `/attendance/${sessionId}?saved=${n}` });
  /** A refused save: the sentence and the posted fields that come back to the sheet. */
  const refused = async (run: ReturnType<typeof save>) => {
    const o = await run;
    assert.equal(o.kind, "returned", JSON.stringify(o));
    return (o as { value: { message: string; fields: Record<string, string> } }).value;
  };
  const marks = async (sessionId: string) =>
    Object.fromEntries((await c.query(`SELECT enrolment_id, status FROM rtt_attendance WHERE rtt_session_id = $1`, [sessionId])).rows.map((r) => [r.enrolment_id, r.status]));
  /** The changes of each save, oldest first. */
  const audited = async (sessionId: string) =>
    (await c.query(`SELECT metadata FROM audit_log WHERE action = 'rtt.attendance.marked' AND entity_id = $1 ORDER BY created_at, id`, [sessionId])).rows.map(
      (r) => r.metadata.changes as Array<Record<string, unknown>>,
    );
  return { t, f, admin, other, ascendCohort, otherCohort, session, enrol, save, saved, refused, marks, audited };
}

const world = async (label: string, run: (w: Awaited<ReturnType<typeof attendanceWorld>>, c: Client) => Promise<void>) =>
  withClient(async (c) => {
    const w = await attendanceWorld(c, label);
    try {
      await run(w, c);
    } finally {
      signIn(null);
      await w.f.cleanup();
    }
  });

test("a saved mark at an ASCEND session changes only with a reason, and each change keeps its own", { skip }, async () => {
  await world("asc-att-reason", async (w) => {
    const s = await w.session(ASCEND, w.ascendCohort);
    const [a, b, c] = [await w.enrol(ASCEND, w.ascendCohort, "Anu"), await w.enrol(ASCEND, w.ascendCohort, "Bela"), await w.enrol(ASCEND, w.ascendCohort, "Chimi")];
    assert.deepEqual(await w.save(s, { [a]: "present", [b]: "absent" }), w.saved(s, 2), "a first mark asks no reason");
    assert.deepEqual((await w.audited(s))[0]!.map((x) => "reason" in x), [false, false]);

    const no = await w.refused(w.save(s, { [a]: "late", [b]: "absent" }));
    assert.match(no.message, /reason/i);
    assert.match(no.message, new RegExp(`Anu ${w.t}`), "names the row at fault");
    assert.doesNotMatch(no.message, /Bela|Chimi/);
    assert.equal(no.fields[`status:${a}`], "late", "the sheet comes back as posted");
    await w.refused(w.save(s, { [a]: "late" }, { [a]: "   " }));
    const long = await w.refused(w.save(s, { [a]: "late" }, { [a]: "x".repeat(201) }));
    assert.equal(long.fields[`reason:${a}`], "x".repeat(201), "what she typed is not thrown away");
    assert.deepEqual(await w.marks(s), { [a]: "present", [b]: "absent" });
    assert.equal((await w.audited(s)).length, 1, "a refusal writes no audit row");

    assert.deepEqual(await w.save(s, { [a]: "late", [b]: "absent" }, { [a]: "  Came after the first hour " }), w.saved(s, 1));
    assert.deepEqual(await w.save(s, { [a]: "excused" }, { [a]: "Sent a doctor's note" }), w.saved(s, 1));
    assert.deepEqual((await w.audited(s)).slice(1), [
      [{ enrolmentId: a, from: "present", to: "late", reason: "Came after the first hour" }],
      [{ enrolmentId: a, from: "late", to: "excused", reason: "Sent a doctor's note" }],
    ]);

    // One row without its reason refuses the whole save, a new mark with it.
    await w.refused(w.save(s, { [a]: "present", [c]: "present" }));
    assert.deepEqual(await w.marks(s), { [a]: "excused", [b]: "absent" });
    // Nothing changed asks nothing, reason or not; "Mark all present" fills the unmarked only.
    assert.deepEqual(await w.save(s, { [a]: "excused", [b]: "absent" }, { [b]: "typed but nothing changed" }), w.saved(s, 0));
    assert.deepEqual(await w.save(s, { [a]: "excused" }, {}, { intent: "all_present" }), w.saved(s, 1));
    assert.deepEqual(await w.marks(s), { [a]: "excused", [b]: "absent", [c]: "present" });
    assert.equal((await w.audited(s)).length, 4);
  });
});

test("webinar minutes are part of the mark: adding or changing them asks the reason too", { skip }, async () => {
  await world("asc-att-minutes", async (w) => {
    const s = await w.session(ASCEND, w.ascendCohort, { type: "webinar", duration_min: 60 });
    const a = await w.enrol(ASCEND, w.ascendCohort, "Anu");
    const post = (minutes: string, reason?: string) => w.save(s, { [a]: "present" }, reason ? { [a]: reason } : {}, { [`minutes:${a}`]: minutes });
    assert.deepEqual(await post(""), w.saved(s, 1));
    await w.refused(post("40"));
    assert.deepEqual(await post("40", "Read from the webinar report"), w.saved(s, 1));
    assert.deepEqual(await post("40"), w.saved(s, 0));
    assert.deepEqual((await w.audited(s))[1], [{ enrolmentId: a, from: "present", to: "present", minutesFrom: null, minutesTo: 40, reason: "Read from the webinar report" }]);
  });
});

test("two saves of one unmarked person at once: one is written, the other is asked why, nothing is overwritten", { skip }, async () => {
  await world("asc-att-twice", async (w) => {
    const s = await w.session(ASCEND, w.ascendCohort);
    const a = await w.enrol(ASCEND, w.ascendCohort, "Anu");
    const db = appDb();
    const mark = (tx: unknown, status: "present" | "absent") =>
      markCohortAttendance(tx as Db, { sessionId: s, marks: new Map([[a, status]]), actorId: w.admin.id });
    let go!: () => void;
    let marked!: () => void;
    const hold = new Promise<void>((r) => (go = r));
    const started = new Promise<void>((r) => (marked = r));
    const first = db.transaction(async (tx) => {
      const r = await mark(tx, "present");
      marked();
      await hold;
      return r;
    });
    await started;
    const second = db.transaction((tx) => mark(tx, "absent"));
    await new Promise((r) => setTimeout(r, 300));
    go();
    const [one, two] = await Promise.all([first, second]);
    assert.equal(one.ok, true);
    assert.deepEqual(two, { ok: false, error: "reason_required", rows: [a] });
    assert.deepEqual(await w.marks(s), { [a]: "present" });
  });
});

test("another programme's session is marked and corrected as before, with no reason", { skip }, async () => {
  await world("asc-att-other", async (w) => {
    const s = await w.session(w.other, w.otherCohort);
    const a = await w.enrol(w.other, w.otherCohort, "Anu");
    assert.deepEqual(await w.save(s, { [a]: "present" }), w.saved(s, 1));
    assert.deepEqual(await w.save(s, { [a]: "absent" }), w.saved(s, 1));
    assert.deepEqual((await w.audited(s))[1], [{ enrolmentId: a, from: "present", to: "absent" }]);
  });
});

test("the data table neither changes nor deletes an ASCEND mark; it still does for another programme", { skip }, async () => {
  await world("asc-att-grid", async (w, c) => {
    const s = await w.session(ASCEND, w.ascendCohort);
    const s2 = await w.session(w.other, w.otherCohort);
    const a = await w.enrol(ASCEND, w.ascendCohort, "Anu");
    const b = await w.enrol(w.other, w.otherCohort, "Bela");
    await w.save(s, { [a]: "present" });
    await w.save(s2, { [b]: "present" });
    const row = async (session: string) => {
      const r = (await c.query(`SELECT * FROM rtt_attendance WHERE rtt_session_id = $1`, [session])).rows[0];
      return r && { id: r.id as string, rttSessionId: r.rtt_session_id as string, teacherId: r.teacher_id, status: r.status as string };
    };
    const [mine, theirs] = [(await row(s))!, (await row(s2))!];
    signIn(w.admin);
    // The row names the participant and leads to the sheet (I-07 of the owner's UAT: it showed nobody).
    const { default: Grid } = await import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");
    const table = String(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "rtt-attendance" }), searchParams: Promise.resolve({ "filter[rttSessionId]": s }) }))));
    const cells = table.split("<tr").find((x) => x.includes(`edit=${mine.id}`)) ?? "";
    assert.match(cells, /Anu[^<]* · ASCEND · /, table.slice(0, 400));
    assert.ok(cells.includes(`href="/attendance/${s}"`), cells);
    const { deleteRowAction } = await grid();
    const gone = await outcome(() => deleteRowAction(form({ entitySlug: "rtt-attendance", rowId: mine.id })));
    assert.equal(gone.kind, "redirect", JSON.stringify(gone));
    assert.match((gone as { location: string }).location, /error=locked/);
    assert.equal((await row(s))?.status, "present");

    const guard = rttAttendanceEntity.guardMutation!;
    const db = appDb() as unknown as AdminDb;
    assert.deepEqual(await guard("update", mine, { ...mine, status: "absent" }, db), { key: ON_SHEET });
    assert.deepEqual(await guard("update", theirs, { ...theirs, rttSessionId: s }, db), { key: ON_SHEET }, "nor is a mark moved onto an ASCEND session");
    assert.equal(await guard("update", theirs, { ...theirs, status: "absent" }, db), null);

    await outcome(() => deleteRowAction(form({ entitySlug: "rtt-attendance", rowId: theirs.id })));
    assert.equal(await row(s2), undefined, "another programme's mark is deleted as before");
  });
});

test(
  "the refusal says where to change an ASCEND mark, in the three languages",
  { skip },
  () => {
    for (const locale of ["en", "hi", "bo"]) {
      const words = JSON.parse(readFileSync(new URL(`../../apps/web/src/i18n/locales/${locale}/adminData.json`, import.meta.url), "utf8"));
      assert.equal(typeof words.guard?.ascendAttendanceOnSheet, "string", locale);
    }
  },
);

test("the sheet asks for a reason only at an ASCEND session, and only beside a mark that is saved", { skip }, async () => {
  await world("asc-att-sheet", async (w) => {
    const s = await w.session(ASCEND, w.ascendCohort);
    const s2 = await w.session(w.other, w.otherCohort);
    const [a, b] = [await w.enrol(ASCEND, w.ascendCohort, "Anu"), await w.enrol(ASCEND, w.ascendCohort, "Bela")];
    const c = await w.enrol(w.other, w.otherCohort, "Chimi");
    await w.save(s, { [a]: "present" });
    await w.save(s2, { [c]: "present" });
    const sheet = async (session: string) => {
      signIn(w.admin);
      const { default: Page } = await sessionPage();
      return render(withAppRouter(await Page({ params: Promise.resolve({ rttSessionId: session }), searchParams: Promise.resolve({}) })));
    };
    const reasons = (html: string) => openingTags(html, "input").map((tg) => attr(tg, "name")).filter((n) => n?.startsWith("reason:"));
    const html = await sheet(s);
    assert.deepEqual(reasons(html), [`reason:${a}`]);
    assert.ok(!reasons(html).includes(`reason:${b}`));
    assert.match(text(html), /changed only with a reason/);
    const plain = await sheet(s2);
    assert.deepEqual(reasons(plain), []);
    assert.doesNotMatch(text(plain), /changed only with a reason/);
  });
});
