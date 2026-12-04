// Training sessions as an admin data table: RTT's, and every other programme's
// (spec 172 R4: RT-10; ADR-12; migration 0047, _post/019).
//
// ── WHAT MUST HOLD ───────────────────────────────────────────────────────────
//
//   - the way an RTT session was always added still works, and is RTT's (a blank
//     programme is RTT): its subject is required, in words;
//   - a session of another programme has no subject and belongs to a cohort of
//     that programme, its phase one of that programme's: each refused in words on
//     the field (the database's rtt_sessions_programme_shape and the composite
//     keys hold it too), and an in-person session is not RTT's;
//   - cancelling is an update of a session that exists, with a reason; the server
//     stamps when and by whom (rtt_sessions_cancel_check wants cancelled_at exactly
//     when the status is cancelled), editing a cancelled session does not
//     re-stamp it, and setting the status back clears the three;
//   - the duties of a cancelled session stay as history, and an edit that would
//     strand a live duty is refused with a sentence;
//   - a CSV names the programme and cohort and reports a bad row by line, in the
//     user's language; two cohorts' sessions of one title are not duplicates;
//   - the grid, and the session pickers elsewhere, name sessions by title, date and
//     programme in English, Hindi and Bhoti.
//
// Executed: the registry as it is; the real server actions, page and CSV import
// as a signed-in user, against Postgres.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, form, type Fixture } from "./_admin-fixture.js";
import { closeAppDb, signIn } from "./_server-actions.js";
import { render, withAppRouter, request, decodeEntities } from "./_ui.js";
import { day, RTT, RTT_ALL, trainingWorld } from "./_training-admin-world.js";
import { ADMIN_ENTITIES } from "../../apps/web/src/admin/registry.ts";
import { loadMessages } from "../../apps/web/src/i18n/config.ts";

const skip = needsDatabase();
after(async () => {
  if (!skip) await closeAppDb();
});

const gridActions = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/actions.ts");
const csv = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/csv.ts");
const gridPage = () => import("../../apps/web/src/app/(authenticated)/admin/data/[entity]/page.tsx");

type State = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };
const create = async (values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).createRowAction(undefined, form({ entitySlug: "rtt-sessions", ...values }))) as State;
const update = async (rowId: string, values: Record<string, string>): Promise<State> =>
  (await (await gridActions()).updateRowAction(undefined, form({ entitySlug: "rtt-sessions", rowId, ...values }))) as State;

const as = (id: string, role: string) => signIn({ id, role });
const text = (html: string) => decodeEntities(html.replace(/<!-- -->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
const msg = (locale: "en" | "hi" | "bo", path: string): string => {
  const v = path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], loadMessages(locale));
  assert.equal(typeof v, "string", `${locale}: ${path} is not a message`);
  return v as string;
};
const NO_NAMES = /violates|constraint|rtt_sessions_|session_staff_|_consistent/i;

/** An RTT subject (phase, term, subject), and a phase of the world's tracking programme. */
async function structure(f: Fixture, t: string, programme: string) {
  const phase = await f.row("phases", { label: `P ${t}`.slice(0, 24), sequence: randomInt(1000, 90000) });
  const term = await f.row("terms", { phase_id: phase, name: "Term 1", sequence: 1 });
  const subject = await f.row("rtt_subjects", { term_id: term, name: `RS ${t}` });
  const ownPhase = await f.row("phases", { label: `Q ${t}`.slice(0, 24), sequence: 1, programme_id: programme });
  return { phase, subject, ownPhase };
}

function cleanUp(f: Fixture, w: { programme: string }, subject: string, users: string[] = []) {
  f.defer(`DELETE FROM rtt_sessions WHERE rtt_subject_id = $1`, [subject]);
  f.defer(`DELETE FROM rtt_sessions WHERE programme_id = $1`, [w.programme]);
  f.defer(`DELETE FROM programme_staff WHERE user_id = ANY($1)`, [users]);
  f.defer(`DELETE FROM session_staff WHERE user_id = ANY($1)`, [users]);
}

test("RTT sessions gain programme, cohort, phase, venue, status and a cancel reason; the cancellation is the server's", () => {
  const e = ADMIN_ENTITIES["rtt-sessions"]!;
  for (const f of ["programmeId", "cohortId", "phaseId", "venue", "status", "cancelReason"]) assert.ok(e.formFields.includes(f), `${f} is not in the form`);
  for (const f of ["cancelledAt", "cancelledByUserId"]) assert.ok(!e.formFields.includes(f), `${f} is a form field`);
  assert.ok(e.duplicateKey!.includes("cohortId"));
  const stamp = e.writeStamp!;
  // On a create nothing is stamped (a new session cannot start cancelled); an update that cancels stamps,
  // one that leaves it cancelled does not, and one that does not cancel clears.
  assert.deepEqual(stamp({ userId: "u1", op: "create" }), {});
  const cancelled = stamp({ userId: "u1", op: "update", before: { status: "scheduled" }, after: { status: "cancelled" } });
  assert.deepEqual(Object.keys(cancelled).sort(), ["cancelledAt", "cancelledByUserId"]);
  assert.equal(cancelled.cancelledByUserId, "u1");
  assert.deepEqual(stamp({ userId: "u1", op: "update", before: { status: "cancelled" }, after: { status: "cancelled" } }), {});
  assert.deepEqual(stamp({ userId: "u1", op: "update", before: { status: "cancelled" }, after: { status: "held" } }), { cancelledAt: null, cancelledByUserId: null, cancelReason: null });
});

test("an RTT session is added the old way and is RTT's; every other programme's has a cohort and no subject, in words", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("rs-shape");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await structure(f, t, w.programme);
      cleanUp(f, w, s.subject);
      as(w.admin, "programme_admin");

      // As before the change: no programme, status or venue in the form.
      const old = await create({ rttSubjectId: s.subject, sequence: "1", title: `Webinar ${t}`, type: "webinar" });
      assert.equal(old.ok, true, JSON.stringify(old));
      const row = (await c.query(`SELECT id, programme_id, cohort_id, status, cancelled_at, rtt_subject_id FROM rtt_sessions WHERE title = $1`, [`Webinar ${t}`])).rows[0];
      assert.deepEqual([row.programme_id, row.cohort_id, row.status, row.cancelled_at, row.rtt_subject_id], [RTT, null, "scheduled", null, s.subject]);
      // Editing it keeps it RTT's.
      const renamed = await update(row.id, { rttSubjectId: s.subject, sequence: "1", title: `Renamed ${t}`, type: "webinar", programmeId: "" });
      assert.equal(renamed.ok, true, JSON.stringify(renamed));
      assert.equal((await c.query(`SELECT programme_id FROM rtt_sessions WHERE id = $1`, [row.id])).rows[0].programme_id, RTT);

      // RTT: the subject is required; an in-person session is for the other programmes.
      const noSubject = await create({ sequence: "2", title: `No subject ${t}`, type: "webinar" });
      assert.match(noSubject.fieldErrors?.rttSubjectId ?? "", /names its subject/, JSON.stringify(noSubject));
      assert.doesNotMatch(JSON.stringify(noSubject), NO_NAMES);
      const inPerson = await create({ rttSubjectId: s.subject, sequence: "2", title: `Venue ${t}`, type: "in_person", venue: "Leh" });
      assert.match(inPerson.fieldErrors?.type ?? "", /online calendar shows/, JSON.stringify(inPerson));

      // Another programme: a cohort, no subject, a cohort and a phase of its own.
      const other = { programmeId: w.programme, sequence: "1", title: `Training ${t}`, type: "in_person", venue: "DIET Leh", scheduledAt: "2026-11-02T10:00" };
      const noCohort = await create(other);
      assert.match(noCohort.fieldErrors?.cohortId ?? "", /belongs to a cohort of that programme/, JSON.stringify(noCohort));
      const withSubject = await create({ ...other, cohortId: w.cohort, rttSubjectId: s.subject });
      assert.match(withSubject.fieldErrors?.rttSubjectId ?? "", /Only an RTT session has a subject/, JSON.stringify(withSubject));
      const rttCohort = await create({ ...other, cohortId: RTT_ALL });
      assert.match(rttCohort.fieldErrors?.cohortId ?? "", /belongs to RTT/, JSON.stringify(rttCohort));
      const rttPhase = await create({ ...other, cohortId: w.cohort, phaseId: s.phase });
      assert.match(rttPhase.fieldErrors?.phaseId ?? "", new RegExp(`phase of T${t.slice(-22)}`), JSON.stringify(rttPhase));
      assert.doesNotMatch(JSON.stringify([noCohort, withSubject, rttCohort, rttPhase]), NO_NAMES);
      assert.equal((await c.query(`SELECT count(*)::int AS n FROM rtt_sessions WHERE programme_id = $1`, [w.programme])).rows[0].n, 0, "refusals added nothing");

      const made = await create({ ...other, cohortId: w.cohort, phaseId: s.ownPhase });
      assert.equal(made.ok, true, JSON.stringify(made));
      const own = (await c.query(`SELECT rtt_subject_id, cohort_id, phase_id, venue, type, status FROM rtt_sessions WHERE programme_id = $1`, [w.programme])).rows;
      assert.deepEqual(own, [{ rtt_subject_id: null, cohort_id: w.cohort, phase_id: s.ownPhase, venue: "DIET Leh", type: "in_person", status: "scheduled" }]);
    } finally {
      await f.cleanup();
    }
  });
});

test("cancelling stamps who and when, needs a reason, is not re-stamped by an edit, and is cleared by setting the status back", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("rs-cancel");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await structure(f, t, w.programme);
      const trainer = await f.user("member", "trainer");
      cleanUp(f, w, s.subject, [trainer]);
      const role = await w.staff(trainer, "trainer", { valid_from: day(-30), cohort_id: w.cohort });
      const session = await w.session(7);
      const duty = await w.duty(session, role, trainer, "trainer");
      as(w.admin, "programme_admin");
      const values = (extra: Record<string, string> = {}) => ({
        programmeId: w.programme,
        cohortId: w.cohort,
        sequence: "1",
        title: `Retitled ${t}`,
        type: "in_person",
        status: "scheduled",
        ...extra,
      });

      // A new session cannot start cancelled; cancelling needs the reason.
      const born = await create({ ...values({ sequence: "9", status: "cancelled", cancelReason: "never held" }) });
      assert.match(born.fieldErrors?.status ?? "", /cannot start cancelled/, JSON.stringify(born));
      const noReason = await update(session, values({ status: "cancelled" }));
      assert.match(noReason.fieldErrors?.cancelReason ?? "", /Say why the session is cancelled/, JSON.stringify(noReason));
      assert.equal((await c.query(`SELECT status, cancelled_at FROM rtt_sessions WHERE id = $1`, [session])).rows[0].status, "scheduled");

      // An edit that would strand the live duty is refused with a sentence (the role is for the first cohort only).
      const stranded = await update(session, values({ cohortId: w.otherCohort }));
      assert.equal(stranded.ok, false);
      assert.ok(stranded.error?.includes(msg("en", "adminData.dbError.dutyKeepsSessionStaffed")), JSON.stringify(stranded));
      assert.doesNotMatch(JSON.stringify(stranded), NO_NAMES);

      // The cancellation: stamped by the server whatever the form said; the duty stays as history.
      const before = Date.now();
      const done = await update(session, values({ status: "cancelled", cancelReason: "Venue flooded", cancelledAt: "2020-01-01T00:00", cancelledByUserId: w.sadmin }));
      assert.equal(done.ok, true, JSON.stringify(done));
      const row = (await c.query(`SELECT status, cancelled_at, cancelled_by_user_id, cancel_reason, title FROM rtt_sessions WHERE id = $1`, [session])).rows[0];
      assert.deepEqual([row.status, row.cancelled_by_user_id, row.cancel_reason, row.title], ["cancelled", w.admin, "Venue flooded", `Retitled ${t}`]);
      assert.ok(Math.abs((row.cancelled_at as Date).getTime() - before) < 60_000, "cancelled now");
      assert.equal((await c.query(`SELECT removed_at FROM session_staff WHERE id = $1`, [duty])).rows[0].removed_at, null, "a cancelled session keeps its duties as history");

      // Editing it again does not move the stamp.
      const stamped = (row.cancelled_at as Date).toISOString();
      const fixed = await update(session, values({ status: "cancelled", cancelReason: "Venue flooded (the hall)", title: `Cancelled ${t}` }));
      assert.equal(fixed.ok, true, JSON.stringify(fixed));
      const again = (await c.query(`SELECT cancelled_at, cancelled_by_user_id, cancel_reason FROM rtt_sessions WHERE id = $1`, [session])).rows[0];
      assert.deepEqual([(again.cancelled_at as Date).toISOString(), again.cancelled_by_user_id, again.cancel_reason], [stamped, w.admin, "Venue flooded (the hall)"]);

      // Back to held: the three are cleared, and the database's check holds.
      const held = await update(session, values({ status: "held", cancelReason: "left over", title: `Held ${t}` }));
      assert.equal(held.ok, true, JSON.stringify(held));
      const cleared = (await c.query(`SELECT status, cancelled_at, cancelled_by_user_id, cancel_reason FROM rtt_sessions WHERE id = $1`, [session])).rows[0];
      assert.deepEqual(cleared, { status: "held", cancelled_at: null, cancelled_by_user_id: null, cancel_reason: null });

      // Only an administrator writes (a mentor may read the grid).
      as(w.member, "member");
      await assert.rejects(update(session, values({ title: "x" })), (e: unknown) => String((e as { digest?: string }).digest).includes("/forbidden"));
    } finally {
      await f.cleanup();
    }
  });
});

test("a CSV names programme and cohort, reports a bad row by line in the user's language, and keeps two cohorts' sessions apart", { skip }, async () => {
  const { importCsv } = await csv();
  await withClient(async (c) => {
    const t = tag("rs-csv");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await structure(f, t, w.programme);
      cleanUp(f, w, s.subject);
      as(w.admin, "programme_admin");
      const code = `T${t.slice(-22)}`;
      for (const locale of ["en", "hi", "bo"] as const) {
        await c.query(`DELETE FROM rtt_sessions WHERE programme_id = $1 OR rtt_subject_id = $2`, [w.programme, s.subject]);
        request.locale = locale;
        const file = [
          "programme,cohort,rttSubjectId,sequence,title,type,venue",
          `Tracking ${t},${code} · C1,,1,Opening ${t},in_person,Leh`,
          // the same title and position in the other cohort: its own session
          `Tracking ${t},${code} · C2,,1,Opening ${t},in_person,Kargil`,
          // the first line again
          `Tracking ${t},${code} · C1,,1,Opening ${t},in_person,Leh`,
          // a cohort missing
          `Tracking ${t},,,2,Closing ${t},in_person,Leh`,
          // an RTT session without its subject
          `RTT,,,3,Webinar ${t},webinar,`,
        ].join("\n");
        const r = await importCsv("rtt-sessions", file);
        assert.equal(r.inserted, 2, `${locale}: ${JSON.stringify(r)}`);
        const byLine = Object.fromEntries(r.errors.map((e) => [e.row, e.message]));
        assert.deepEqual(Object.keys(byLine).sort(), ["4", "5", "6"], `${locale}: ${JSON.stringify(r.errors)}`);
        assert.ok(byLine[4]!.includes(msg(locale, "adminData.import.repeatsLine").replace("{line}", "2")), `${locale}: line 4: ${byLine[4]}`);
        assert.ok(byLine[5]!.includes(msg(locale, "adminData.validation.sessionOtherNeedsCohort")), `${locale}: line 5: ${byLine[5]}`);
        assert.ok(byLine[6]!.includes(msg(locale, "adminData.validation.sessionRttNeedsSubject")), `${locale}: line 6: ${byLine[6]}`);
        assert.doesNotMatch(JSON.stringify(r.errors), NO_NAMES);
        const rows = (await c.query(`SELECT cohort_id, venue FROM rtt_sessions WHERE programme_id = $1 ORDER BY venue`, [w.programme])).rows;
        assert.deepEqual(rows, [{ cohort_id: w.otherCohort, venue: "Kargil" }, { cohort_id: w.cohort, venue: "Leh" }], `${locale}: both cohorts' sessions`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});

test("the grid, and the session pickers elsewhere, name sessions by title, date and programme in English, Hindi and Bhoti", { skip }, async () => {
  await withClient(async (c) => {
    const t = tag("rs-ui");
    const f = fixture(c, t);
    try {
      const w = await trainingWorld(f, t);
      const s = await structure(f, t, w.programme);
      cleanUp(f, w, s.subject);
      const session = await w.session(5);
      await c.query(`UPDATE rtt_sessions SET type = 'in_person', venue = 'DIET Leh' WHERE id = $1`, [session]);
      const title = (await c.query(`SELECT title FROM rtt_sessions WHERE id = $1`, [session])).rows[0].title as string;
      const { default: Grid } = await gridPage();
      request.cookies = { "gml-device": "desktop" };
      for (const locale of ["en", "hi", "bo"] as const) {
        as(w.admin, "programme_admin");
        request.locale = locale;
        const grid = text(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "rtt-sessions" }), searchParams: Promise.resolve({}) }))));
        assert.ok(grid.includes(msg(locale, "adminData.entities.rtt-sessions.label")), `${locale}: the title`);
        for (const col of ["programmeId", "cohortId", "venue", "status"]) assert.ok(grid.includes(msg(locale, `adminData.entities.rtt-sessions.columns.${col}`)), `${locale}: column ${col}`);
        assert.ok(grid.includes(`Tracking ${t}`) && grid.includes(`C1 ${t}`) && grid.includes("DIET Leh"), `${locale}: programme, cohort and venue`);
        assert.ok(grid.includes(msg(locale, "adminData.entities.rtt-sessions.enum.status.scheduled")), `${locale}: the status`);
        assert.ok(grid.includes(msg(locale, "adminData.entities.rtt-sessions.enum.type.in_person")), `${locale}: the type`);
        assert.ok(grid.includes(msg(locale, "adminData.entities.rtt-sessions.help.cancelReason")), `${locale}: the form's help`);
        assert.ok(!grid.includes(session), `${locale}: no id`);
        if (locale !== "en") assert.ok(!grid.includes(msg("en", "adminData.entities.rtt-sessions.label")), `${locale}: English title`);

        // Another grid that links to a session names it with its date and programme.
        const attendance = text(await render(withAppRouter(await Grid({ params: Promise.resolve({ entity: "session-staff" }), searchParams: Promise.resolve({}) }))));
        assert.ok(attendance.includes(`${title} · ${day(5)} · T${t.slice(-22)}`), `${locale}: the session picker names title, date and programme`);
      }
    } finally {
      request.locale = "en";
      await f.cleanup();
    }
  });
});
