// Workflow A, teacher transfer (spec 172, RT-03/RT-07; master plan E.9).
//
// Tsering teaches at Nyoma from 2022, moves to Leh in 2023. The transfer keeps
// both postings with their years, leaves her RTT records where they were (they
// are keyed to her teacher row, not to a school), and her old school's classes
// drop out of her own views. Corrections, earlier postings and refusals too.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomInt } from "node:crypto";
import "./_ui.js"; // the @/ alias and server-only stub for lib/teaching
import { needsDatabase, withClient, tag } from "./_harness.js";
import { fixture, type Fixture } from "./_admin-fixture.js";
import { closeAppDb } from "./_server-actions.js";

const skip = needsDatabase();
const webRequire = createRequire(new URL("../../apps/web/package.json", import.meta.url));
after(closeAppDb);

const lib = () => import("../../apps/web/src/lib/teachers/postings.ts");
const appDb = () => (webRequire("@gml/db") as typeof import("@gml/db")).db;

async function world(f: Fixture, t: string) {
  const district = await f.row("districts", { name: `Leh ${t}`, code: t.slice(-12) });
  const zone = await f.row("zones", { district_id: district, name: `Z ${t}` });
  const nyoma = await f.row("schools", { zone_id: zone, name: `Nyoma ${t}`, code: `n${t.slice(-11)}` });
  const leh = await f.row("schools", { zone_id: zone, name: `Leh ${t}`, code: `l${t.slice(-11)}` });
  const admin = await f.user("super_admin", "sadmin");
  const teacher = await f.row("teachers", { school_id: nyoma, full_name: `Tsering ${t}` });
  return { nyoma, leh, admin, teacher };
}

test("Nyoma 2022-2023 then Leh 2023-present: both postings kept, RTT records untouched, old classes gone", { skip }, async () => {
  const { transferTeacher, postingHistory } = await lib();
  const { myClassLinks } = await import("../../apps/web/src/lib/teaching/index.ts");
  await withClient(async (c) => {
    const t = tag("transfer");
    const f = fixture(c, t);
    try {
      const { nyoma, leh, admin, teacher } = await world(f, t);
      const klass = await f.row("classes", { school_id: nyoma, grade: 5, stage: "primary" });
      await f.row("teacher_classes", { teacher_id: teacher, class_id: klass });
      // An RTT attendance mark taken while she was at Nyoma, under an RTT phase of
      // her own (phases.programme_id defaults to RTT). Borrowing whatever RTT phase
      // existed put this term under another file's phase and broke that file's
      // cleanup in a parallel run (V, gate 5 on 9788498).
      const phase = await f.row("phases", { label: `TR ${t}`.slice(0, 24), sequence: 4_000_000 + randomInt(1_000_000_000) });
      const term = await f.row("terms", { phase_id: phase, name: `T ${t}`, sequence: 900 + Math.floor(Math.random() * 99) });
      const subject = await f.row("rtt_subjects", { term_id: term, name: `S ${t}` });
      const session = await f.row("rtt_sessions", { rtt_subject_id: subject, sequence: 1, title: `Session ${t}` });
      await f.row("rtt_attendance", { rtt_session_id: session, teacher_id: teacher, status: "present" });
      assert.equal((await myClassLinks(appDb(), teacher)).length, 1);

      const db = appDb();
      const result = await db.transaction((tx) =>
        transferTeacher(tx, { teacherId: teacher, toSchoolId: leh, leftYear: 2023, startYear: 2023, currentStartYear: 2022, removeClassLinks: true, actorId: admin }),
      );
      assert.equal(result.fromSchoolId, nyoma);
      assert.equal(result.removedClassLinkIds.length, 1);

      const history = await postingHistory(db, teacher);
      assert.deepEqual(
        history.map((p) => [p.schoolName, p.startYear, p.endYear, p.source]),
        [
          [`Nyoma ${t}`, 2022, 2023, "auto"],
          [`Leh ${t}`, 2023, null, "transfer"],
        ],
      );
      assert.equal((await c.query("SELECT school_id FROM teachers WHERE id = $1", [teacher])).rows[0].school_id, leh);
      const opened = (await c.query("SELECT created_by_user_id FROM teacher_postings WHERE id = $1", [result.openedPostingId])).rows[0];
      assert.equal(opened.created_by_user_id, admin, "who transferred her is recorded");
      const marks = await c.query("SELECT status FROM rtt_attendance WHERE teacher_id = $1", [teacher]);
      assert.deepEqual(marks.rows, [{ status: "present" }], "her RTT record stays hers across the transfer");
      assert.deepEqual(await myClassLinks(db, teacher), [], "the old school's class is no longer hers");
    } finally {
      await f.cleanup();
    }
  });
});

test("a link left at the old school (no removal) is still not hers after the transfer", { skip }, async () => {
  const { transferTeacher } = await lib();
  const { myClassLinks, teachesClass } = await import("../../apps/web/src/lib/teaching/index.ts");
  await withClient(async (c) => {
    const t = tag("transfer-keep");
    const f = fixture(c, t);
    try {
      const { nyoma, leh, admin, teacher } = await world(f, t);
      const klass = await f.row("classes", { school_id: nyoma, grade: 6, stage: "upper_primary" });
      await f.row("teacher_classes", { teacher_id: teacher, class_id: klass });
      await appDb().transaction((tx) =>
        transferTeacher(tx, { teacherId: teacher, toSchoolId: leh, leftYear: 2024, startYear: 2024, currentStartYear: 2020, removeClassLinks: false, actorId: admin }),
      );
      assert.equal((await c.query("SELECT count(*)::int AS n FROM teacher_classes WHERE teacher_id = $1", [teacher])).rows[0].n, 1, "the link row is kept");
      assert.deepEqual(await myClassLinks(appDb(), teacher), []);
      assert.equal(await teachesClass(appDb(), teacher, klass), false);
    } finally {
      await f.cleanup();
    }
  });
});

test("refusals: same school, impossible years, an overlapping earlier posting", { skip }, async () => {
  const { transferTeacher, addPastPosting, PostingRefused, currentIstYear } = await lib();
  await withClient(async (c) => {
    const t = tag("transfer-refuse");
    const f = fixture(c, t);
    try {
      const { nyoma, leh, admin, teacher } = await world(f, t);
      const db = appDb();
      const refused = (code: string) => (e: unknown) => e instanceof PostingRefused && e.code === code;
      await assert.rejects(db.transaction((tx) => transferTeacher(tx, { teacherId: teacher, toSchoolId: nyoma, leftYear: 2024, startYear: 2024, removeClassLinks: false, actorId: admin })), refused("sameSchool"));
      await assert.rejects(db.transaction((tx) => transferTeacher(tx, { teacherId: teacher, toSchoolId: leh, leftYear: 2024, startYear: 2023, removeClassLinks: false, actorId: admin })), refused("years"), "start before leaving");
      await assert.rejects(db.transaction((tx) => transferTeacher(tx, { teacherId: teacher, toSchoolId: leh, leftYear: currentIstYear() + 5, startYear: currentIstYear() + 5, removeClassLinks: false, actorId: admin })), refused("years"), "far future");

      await db.transaction((tx) => addPastPosting(tx, { teacherId: teacher, schoolId: leh, startYear: 2015, endYear: 2018, actorId: admin }));
      await assert.rejects(db.transaction((tx) => addPastPosting(tx, { teacherId: teacher, schoolId: nyoma, startYear: 2016, endYear: 2017, actorId: admin })), refused("overlap"));
      // The shared-year rule allows a back-to-back posting.
      await db.transaction((tx) => addPastPosting(tx, { teacherId: teacher, schoolId: nyoma, startYear: 2018, endYear: 2020, actorId: admin }));
      assert.equal((await c.query("SELECT count(*)::int AS n FROM teacher_postings WHERE teacher_id = $1", [teacher])).rows[0].n, 3);
    } finally {
      await f.cleanup();
    }
  });
});

test("a correction rewrites the current posting in place, without history", { skip }, async () => {
  const { correctCurrentSchool, postingHistory } = await lib();
  await withClient(async (c) => {
    const t = tag("transfer-correct");
    const f = fixture(c, t);
    try {
      const { leh, admin, teacher } = await world(f, t);
      await appDb().transaction((tx) => correctCurrentSchool(tx, { teacherId: teacher, schoolId: leh, actorId: admin }));
      const history = await postingHistory(appDb(), teacher);
      assert.deepEqual(history.map((p) => [p.schoolId, p.endYear]), [[leh, null]], "one posting, now at the right school");
    } finally {
      await f.cleanup();
    }
  });
});

test("the overlap helper agrees with the database rule", async () => {
  const { postingsConflict, postingYearOptions, currentIstYear } = await lib();
  assert.equal(postingsConflict({ startYear: 2022, endYear: 2023 }, { startYear: 2023, endYear: null }), false);
  assert.equal(postingsConflict({ startYear: 2018, endYear: 2025 }, { startYear: 2020, endYear: 2021 }), true);
  assert.equal(postingsConflict({ startYear: 2018, endYear: 2022 }, { startYear: null, endYear: null }), false);
  assert.equal(postingsConflict({ startYear: null, endYear: 2021 }, { startYear: 2020, endYear: 2022 }), true);
  const years = postingYearOptions();
  assert.equal(years[0], currentIstYear() + 1);
  assert.equal(years.at(-1), 1970);
});
